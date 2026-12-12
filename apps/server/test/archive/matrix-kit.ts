import { createRequire } from 'node:module'
import { formatEtag } from '@tabtab/api-contract'
import { b3Env, DIAGRAM, type B3Env } from '../b3/env.js'
import { body, etagOf } from '../work/env.js'
import { ROUTE_CLASSES, type RouteClass } from './route-classes.js'

// spec-0018 T-3: write-matrix ve explicit-open testlerinin ortak dünyası. `openapi.json`'dan her rota için geçerli bir gövde üretilir
// (zorunlu alanlar; ULID örneği ya da bağlamdaki gerçek kimlik); böylece rota başına elle gövde yazılmaz ve yeni rota sınıfsız kalmaz.
const require = createRequire(import.meta.url)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const OPENAPI = require('../../../../packages/api-contract/openapi.json') as any

export const ALL_SCOPES = ['read', 'write:issues', 'write:questions', 'write:specs', 'write:comments', 'write:docs', 'write:approvals', 'gate:spec-critic', 'gate:appsec', 'gate:architecture-board']

export interface World {
  w: B3Env
  /** Arşivli proje A ve etkin proje B. */
  A: { id: string; code: string }
  B: { id: string; code: string }
  /** Kayıt türü -> arşivli A'daki örnek kayıt kimliği. */
  ids: Record<string, string>
  /** B projesindeki örnek kayıtlar (bağlantı testi için). */
  idsB: Record<string, string>
  inA: Awaited<ReturnType<B3Env['agent']>>
  outB: Awaited<ReturnType<B3Env['agent']>>
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const resolve = (s: any): any => {
  if (s && s.$ref) return resolve(s.$ref.split('/').slice(1).reduce((o: any, k: string) => o[k], OPENAPI)) // eslint-disable-line @typescript-eslint/no-explicit-any
  return s
}

type Over = (name: string) => unknown
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function gen(schema: any, over: Over, name = ''): any {
  const s = resolve(schema)
  if (!s) return undefined
  const o = name ? over(name) : undefined
  if (o !== undefined) return o
  if (s.const !== undefined) return s.const
  if (s.enum) return s.enum[0]
  if (s.allOf) return Object.assign({}, ...s.allOf.map((x: unknown) => gen(x, over)))
  const alt = s.anyOf ?? s.oneOf
  if (alt) {
    const pick = alt.map(resolve).find((x: { type?: string }) => x.type !== 'null') ?? alt[0]
    return gen(pick, over, name)
  }
  if (s.example !== undefined) return s.example
  switch (s.type) {
    case 'object': {
      const out: Record<string, unknown> = {}
      for (const k of Object.keys(s.properties ?? {})) {
        if ((s.required ?? []).includes(k)) out[k] = gen(s.properties[k], over, k)
      }
      const first = Object.keys(s.properties ?? {})[0]
      if (first && Object.keys(out).length === 0 && (s.minProperties ?? 0) >= 1 || (first && Object.keys(out).length === 0 && name === '')) out[first] = gen(s.properties[first], over, first)
      return out
    }
    case 'array':
      return (s.minItems ?? 0) > 0 ? [gen(s.items, over)] : []
    case 'integer':
    case 'number':
      return s.minimum ?? 1
    case 'boolean':
      return true
    case 'string':
      if (s.format === 'date-time') return '2026-12-01T10:00:00.000Z'
      if (s.format === 'date') return '2026-12-01'
      if (typeof s.pattern === 'string' && s.pattern.includes('#[0-9a-fA-F]{6}')) return '#112233'
      if (typeof s.pattern === 'string' && s.pattern.includes('[0-9]{4}-[0-9]{2}-[0-9]{2}')) return '2026-12-01'
      return 'x'.repeat(Math.max(s.minLength ?? 1, 1))
    default:
      return {}
  }
}

/** Yol anahtarı (`POST /questions/:id::answer-typed`) -> openapi yolu (`/questions/{id}:answer-typed`). */
// eslint-disable-next-line no-control-regex
export const openapiPath = (key: string): string => key.split(' ')[1]!.replace(/::/g, '\u0000').replace(/:(\w+)/g, '{$1}').replace(/\u0000/g, ':')

export function bodySchema(key: string): unknown {
  const method = key.split(' ')[0]!.toLowerCase()
  const op = OPENAPI.paths[openapiPath(key)]?.[method]
  const c = op?.requestBody?.content
  return c?.['application/json']?.schema
}

const FIRST: Record<string, string> = {
  questions: 'question', decisions: 'decision', specs: 'spec', approvals: 'approval', issues: 'issue', documents: 'document', diagrams: 'diagram', expectations: 'expectation', digests: 'report', goals: 'goal', risks: 'risk',
  requirements: 'requirement', phases: 'phase', reports: 'report', deliveries: 'delivery', 'work-packages': 'workPackage', cycles: 'cycle', modules: 'module', glossary: 'glossary', schedules: 'schedule', projects: 'project',
}

/** Yoldaki `:param`ları bağlamdaki kimliklerle doldurur; `:id::eylem` gibi parçalar korunur. */
export function urlFor(key: string, W: World, ids: Record<string, string> = W.ids): string {
  const path = key.split(' ')[1]!
  const segs = path.split('/').filter(Boolean)
  const first = segs[0]!
  const type = first === 'plans' ? 'planItem' : first === 'penpot' ? 'penpotLink' : first === 'chat' ? (segs[1] === 'messages' ? 'chatMessage' : 'channel') : (FIRST[first] ?? first)
  const out = segs.map((seg, i) => {
    const m = /^:(\w+)(::.*)?$/.exec(seg)
    if (!m) return seg
    const suffix = m[2] ? m[2].slice(1) : ''
    const name = m[1]!
    let v: string
    if (name === 'id') v = i === 1 || (first === 'plans' && i === 2) || (first === 'penpot' && i === 2) || (first === 'chat' && i === 2) ? (first === 'projects' ? W.A.id : (ids[type] ?? 'MISSING')) : 'MISSING'
    else if (name === 'pid') v = path.includes('/pins/') ? (ids.pin ?? 'MISSING') : (ids[`${type}Proposal`] ?? 'MISSING')
    else if (name === 'fid') v = ids.finding ?? 'MISSING'
    else if (name === 'n') v = '1'
    else if (name === 'gate') v = 'spec-critic'
    else if (name === 'targetId') v = ids.issue2 ?? 'MISSING'
    else if (name === 'stateId') v = ids.state ?? 'MISSING'
    else if (name === 'linkId') v = ids.projectLink ?? 'MISSING'
    else if (name === 'kind') v = 'git_push'
    else v = 'MISSING'
    return v + suffix
  })
  return '/' + out.join('/').replace(/::/g, ':')
}

export function overrides(W: Pick<World, 'A' | 'ids'>): Over {
  const { A, ids } = W
  const m: Record<string, unknown> = {
    projectId: A.id,
    project: A.code,
    projects: [A.code],
    issueId: ids.issue,
    questionId: ids.question,
    specId: ids.spec,
    decisionId: ids.decision,
    phaseId: ids.phase,
    stateId: ids.state,
    targetId: ids.issue2,
    parentId: ids.issue2,
    documentId: ids.document,
    diagramId: ids.diagram,
    channelId: ids.channel,
    versionN: 1,
    note: 'not',
    reason: 'neden',
  }
  return (name) => m[name]
}

export interface Snap {
  [table: string]: string
}
const SKIP_TABLES = /^(audit|idempot|session|rate|schema|sqlite|_)/
export function snapshot(w: B3Env): Snap {
  const out: Snap = {}
  const tables = (w.env.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string }>).map((t) => t.name)
  for (const t of tables) {
    if (SKIP_TABLES.test(t) || /_fts/.test(t)) continue
    const cols = (w.env.db.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string }>).map((c) => c.name)
    const sums = ['version', 'updated_at', 'status'].filter((c) => cols.includes(c)).map((c) => (c === 'version' ? 'COALESCE(SUM(version),0)' : `COALESCE(MAX(${c}),'')`))
    const r = w.env.db.prepare(`SELECT COUNT(*) AS c${sums.map((s, i) => `, ${s} AS s${i}`).join('')} FROM ${t}`).get() as Record<string, unknown>
    out[t] = JSON.stringify(r)
  }
  return out
}
export function diffSnap(a: Snap, b: Snap): string[] {
  return Object.keys(a).filter((t) => a[t] !== b[t]).map((t) => `${t}: ${a[t]} -> ${b[t]}`)
}

const post = async (w: B3Env, path: string, b: unknown, tag: string): Promise<Record<string, any>> => { // eslint-disable-line @typescript-eslint/no-explicit-any
  const r = await w.ceo('POST', path, { body: b, headers: { 'idempotency-key': `seed-${tag}-${Math.random().toString(36).slice(2, 12)}` } })
  if (r.statusCode >= 300) throw new Error(`tohum ${path} ${r.statusCode}: ${r.body.slice(0, 700)}`)
  return body(r)
}

const SEED_ROUTES: Array<[string, string, string]> = [
  ['issue2', 'POST /issues', 'issue2'],
  ['expectation', 'POST /expectations', 'x'],
  ['goal', 'POST /goals', 'x'],
  ['risk', 'POST /risks', 'x'],
  ['requirement', 'POST /requirements', 'x'],
  ['report', 'POST /reports', 'x'],
  ['delivery', 'POST /deliveries', 'x'],
  ['workPackage', 'POST /work-packages', 'x'],
  ['cycle', 'POST /cycles', 'x'],
  ['module', 'POST /modules', 'x'],
  ['glossary', 'POST /glossary', 'x'],
]

/** Dünya: A (içinde her tür kayıt, sonra arşivlenir) ve B (etkin). Ajanlar: A kapsamında ve yalnız B kapsamında. */
export async function buildWorld(): Promise<World> {
  const w = await b3Env()
  const pa = await w.project('AR')
  const pb = await w.project('BR')
  const A = { id: pa.id, code: 'AR' }
  const B = { id: pb.id, code: 'BR' }
  const ids: Record<string, string> = { phase: pa.activePhaseId, state: pa.states[0]!.id }
  const idsB: Record<string, string> = { phase: pb.activePhaseId }
  const W = { A, ids } as World
  const issue = await w.issue(A.id)
  ids.issue = issue.id
  const ov = overrides(W)
  for (const [type, key] of SEED_ROUTES.map((x) => [x[0], x[1]] as const)) {
    const sch = bodySchema(key)
    const b = gen(sch, ov)
    ids[type] = (await post(w, key.split(' ')[1]!, b, type)).id as string
  }
  // soru + cevaplanmış soru -> karar
  const q = await post(w, '/questions', { projectId: A.id, title: 'Açık soru', options: [{ label: 'a' }, { label: 'b' }] }, 'q1')
  ids.question = q.id
  const q2 = await post(w, '/questions', { projectId: A.id, title: 'Cevaplanan', options: [{ label: 'a' }, { label: 'b' }] }, 'q2')
  const got = await w.ceo('GET', `/questions/${q2.id}`)
  const optionId = body(got).options[0].id as string
  expectOk(await w.ceo('POST', `/questions/${q2.id}/answer`, { body: { optionId }, headers: { 'if-match': etagOf(got) } }), 'cevap')
  const got2 = await w.ceo('GET', `/questions/${q2.id}`)
  const dec = await w.ceo('POST', `/questions/${q2.id}:to-decision`, { headers: { 'if-match': etagOf(got2) } })
  expectOk(dec, 'karardan')
  ids.decision = body(dec).id
  ids.spec = '01J9Z3K8M6Q4W2T7V5X1B0SP01'
  ids.approval = '01J9Z3K8M6Q4W2T7V5X1B0AP01'
  const NOW = '2026-12-01T10:00:00.000Z'
  w.env.db.prepare("INSERT INTO spec (id, key, project_id, title, status, created_at, updated_at, created_by, lane, author) VALUES (?, 'SK-1', ?, 'Sp', 'awaiting_signature', ?, ?, 'ceo', 1, 'ceo')").run(ids.spec, A.id, NOW, NOW)
  w.env.db.prepare("INSERT INTO spec_version (spec_id, n, label, body, body_hash, summary, author, created_at) VALUES (?, 1, 'v1', 'gövde', 'h', '', 'ceo', ?)").run(ids.spec, NOW)
  w.env.db.prepare("INSERT INTO approval (id, key, project_id, title, status, type, created_at, updated_at, created_by, requested_by) VALUES (?, 'AK-1', ?, 'O', 'pending', 'deploy', ?, ?, 'ceo', 'ceo')").run(ids.approval, A.id, NOW, NOW)
  const d = await w.doc(A.id)
  ids.document = d.id as string
  const g = await w.diagram(A.id)
  ids.diagram = g.id as string
  ids.documentProposal = (await post(w, `/documents/${ids.document}/proposals`, { body: '# yeni', summary: 'öneri' }, 'dp')).id
  ids.diagramProposal = (await post(w, `/diagrams/${ids.diagram}/proposals`, { body: { ...DIAGRAM, nodes: [...DIAGRAM.nodes, { id: 'c', label: 'Yeni', kind: 'süreç', status: null, x: 240, y: 0 }] }, summary: 'öneri' }, 'gp')).id
  ids.proposal = ids.documentProposal
  ids.pin = (await post(w, `/diagrams/${ids.diagram}/pins`, { nodeId: 'a', questionId: ids.question }, 'pin')).id
  ids.finding = '01J9Z3K8M6Q4W2T7V5X1B0C8DE'
  ids.issueB = (await w.issue(B.id)).id
  idsB.issue = ids.issueB
  idsB.question = (await post(w, '/questions', { projectId: B.id, title: 'B sorusu', options: [{ label: 'a' }, { label: 'b' }] }, 'qb')).id
  for (const [k, path, b] of [['channel', '/chat/record-channels', { recordType: 'question', recordId: ids.question }]] as const) {
    try {
      ids[k] = (await post(w, path, b, k)).id
      ids.chatMessage = (await post(w, `/chat/channels/${ids.channel}/messages`, { text: 'merhaba' }, 'msg')).id
    } catch (e) {
      ids.seedErrors = `${ids.seedErrors ?? ''}${(e as Error).message.slice(0, 160)}; `
    }
  }
  const tryseed = async (label: string, f: () => Promise<void>): Promise<void> => {
    try {
      await f()
    } catch (e) {
      ids.seedErrors = `${ids.seedErrors ?? ''}[${label}] ${(e as Error).message.slice(0, 800)}\n`
    }
  }
  await tryseed('plan', async () => {
    await post(w, `/projects/${A.id}/plans:ensure`, {}, 'pe')
    const item = await post(w, `/projects/${A.id}/plans/items`, gen(bodySchema('POST /projects/:id/plans/items'), ov), 'pi')
    ids.planItem = item.id
  })
  // Ajanlar tohumdan ÖNCE açılır: zamanlanmış iş gerçek bir ajana bağlanır (`agentId` doğrulanır).
  const inA = await w.agent('ina', ALL_SCOPES, [A.code])
  const outB = await w.agent('outb', ALL_SCOPES, [B.code])
  await tryseed('schedule', async () => {
    ids.schedule = (await post(w, '/schedules', { agentId: inA.id, projectId: A.id, title: 'Zamanlı', cron: '0 9 * * 1', kind: 'issue' }, 'sc')).id
  })
  await tryseed('projectLink', async () => {
    const r = await post(w, `/projects/${A.id}/links`, { label: 'L', url: 'https://example.com' }, 'pl')
    ids.projectLink = (r.links?.at(-1)?.id ?? r.id) as string
  })
  // başka projeden arşivli kayda bağlar (explicit-open): B işi -> A işi ilişkisi; A belgesi -> B belgesi `[[bağ]]`
  await tryseed('refs', async () => {
    const docB = await w.doc(B.id, { title: 'Hedef B' })
    idsB.document = docB.id as string
    const gd = await w.ceo('GET', `/documents/${ids.document}`)
    expectOk(await w.ceoMatch('PATCH', `/documents/${ids.document}`, etagOf(gd), { body: '# Mimari\n\nbkz [[Hedef B]]' }), 'belge bağı')
  })
  // arşivle
  const cur = await w.ceo('GET', `/projects/${A.code}`)
  expectOk(await w.ceoMatch('PATCH', `/projects/${A.code}`, etagOf(cur), { status: 'archived' }), 'arşivle')
  return { w, A, B, ids, idsB, inA, outB }
}

function expectOk(r: { statusCode: number; body: string }, what: string): void {
  if (r.statusCode >= 300) throw new Error(`${what}: ${r.statusCode} ${r.body.slice(0, 300)}`)
}

export const routesOf = (cls: RouteClass): string[] => Object.entries(ROUTE_CLASSES).filter(([, v]) => v[0] === cls).map(([k]) => k)
export { formatEtag }

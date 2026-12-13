import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ROUTE_CLASSES } from './route-classes.js'
import { workEnv, type WorkEnv } from '../work/env.js'

// spec-0018 AC-2 (REQ-3): arşivli projenin her kayıt türü, `list` sınıfındaki her GET rotasında gizli; projesiz kayıtlar kalır.
// Tohum ham SQL ile (HTTP yazma yolları arşivli projede 409 verir; burada amaç okuma süzgeci). Arşivleme gerçek PATCH ile.

const NOW = '2026-12-01T10:00:00.000Z'
const MARK = 'zzarch'
/** Kayıt türü -> tablo; her türden bir kayıt arşivli projede, bir kayıt (kontrol) canlı projede. */
const TABLES = ['question', 'decision', 'spec', 'approval', 'expectation', 'issue', 'risk', 'document', 'diagram', 'goal', 'requirement', 'work_package', 'delivery', 'report', 'phase', 'cycle', 'module'] as const

// SSE akışı: bir `inject` yanıtı hiç bitmez; arşiv süzgeci olay yayını `events` modülünün testlerinde (T-3 dışı, ayrı rota).
const STREAM_ROUTES = new Set(['GET /events'])
/** Zorunlu sorgu parametresi isteyen list rotaları. */
const QUERY: Record<string, (ids: string[]) => string> = {
  'GET /search': () => `?q=${MARK}`,
  'GET /refs': (ids) => `?ids=${ids.slice(0, 40).join(',')}`,
}

let w: WorkEnv
let agentSeq = 0
let archivedId: string
let liveId: string
const archivedMarks: string[] = []
let seq = 0

function insert(table: string, vals: Record<string, unknown>): string {
  const cols = w.env.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string; type: string; notnull: number; dflt_value: string | null; pk: number }>
  const row: Record<string, unknown> = { id: `01ZZ${String(++seq).padStart(22, '0')}`, created_at: NOW, updated_at: NOW, created_by: 'ceo', ...vals }
  for (const c of cols) if (c.notnull && c.dflt_value === null && row[c.name] === undefined) row[c.name] = c.type === 'INTEGER' ? 1 : c.name === 'start' || c.name === 'end' ? '2026-12-01' : 'x'
  const names = Object.keys(row).filter((k) => cols.some((c) => c.name === k))
  w.env.db.prepare(`INSERT INTO ${table} (${names.map((n) => `"${n}"`).join(',')}) VALUES (${names.map((n) => `@${n}`).join(',')})`).run(row)
  return row.id as string
}

function seedAll(projectId: string, tag: string, stateId: string): string[] {
  const marks: string[] = [projectId]
  for (const t of TABLES) {
    const title = `${MARK} ${tag} ${t}`
    const extra: Record<string, unknown> = {}
    if (t === 'issue') Object.assign(extra, { status: 'todo', state_id: stateId, sequence: ++seq })
    if (t === 'approval') Object.assign(extra, { status: 'pending', type: 'deploy', requested_by: 'ceo' })
    if (t === 'question') Object.assign(extra, { status: 'open', asked_by: 'ceo' })
    if (t === 'spec') Object.assign(extra, { status: 'awaiting_signature', lane: 1, author: 'ceo' })
    if (t === 'phase') Object.assign(extra, { status: 'planned' })
    if (t === 'risk') Object.assign(extra, { probability: 2, impact: 2 })
    if (t === 'report') Object.assign(extra, { author_id: 'ceo' })
    const key = `ZZ${tag}-${t}`.toUpperCase().replace(/_/g, '')
    const id = insert(t, { project_id: projectId, key, title, ...extra })
    if (t === 'spec') insert('spec_version', { spec_id: id, n: 1, label: 'v1', body: `${title} gövde`, body_hash: 'h', author: 'ceo' })
    if (t === 'diagram') insert('diagram_version', { diagram_id: id, n: 1, body: '{"nodes":[],"edges":[]}', body_hash: 'h', author: 'ceo', source: 'ui', search_text: `${title} gövde` })
    marks.push(id, key, title)
  }
  const ch = insert('chat_channel', { kind: 'project', project_id: projectId, name: `${MARK} ${tag} kanal` })
  marks.push(ch)
  insert('chat_message', { channel_id: ch, author: 'ceo', body: `${MARK} ${tag} mesaj`, seq: 1000 + ++seq })
  const n = insert('notification', { kind: 'bildirim', title: `${MARK} ${tag} bildirim`, to_path: '/x', visibility: 'internal', project_id: projectId })
  marks.push(n, `${MARK} ${tag} bildirim`)
  return marks
}

beforeAll(async () => {
  w = await workEnv()
  const ar = await w.project('ZA')
  const lv = await w.project('ZL')
  archivedId = ar.id
  liveId = lv.id
  archivedMarks.push(...seedAll(ar.id, 'arch', ar.states[0]!.id))
  seedAll(lv.id, 'live', lv.states[0]!.id)
  // projesiz bildirim ve dosya: arşiv süzgecinden etkilenmez
  insert('notification', { kind: 'bildirim', title: `${MARK} projesiz bildirim`, to_path: '/x', visibility: 'internal', project_id: null })
  insert('file', { sha256: 'a'.repeat(64), name: 'projesiz.txt', mime: 'text/plain', size: 1, kind: 'attachment', project_id: null })
  insert('file', { sha256: 'b'.repeat(64), name: 'arsivli.txt', mime: 'text/plain', size: 1, kind: 'attachment', project_id: ar.id })
  const etag = (await w.ceo('GET', `/projects/ZA`)).headers.etag as string
  const r = await w.ceoMatch('PATCH', `/projects/ZA`, etag, { status: 'archived' })
  expect(r.statusCode, r.body).toBe(200)
})
afterAll(async () => w?.close())

const LISTS = Object.entries(ROUTE_CLASSES)
  .filter(([k, [c]]) => c === 'list' && k.startsWith('GET ') && !STREAM_ROUTES.has(k))
  .map(([k]) => k)

describe('AC-2 list rotaları arşivli projeyi gizler', () => {
  it('envanterde list rotaları var (boş küme testi geçirmesin)', () => {
    expect(LISTS.length).toBeGreaterThan(30)
  })

  it.each(LISTS)('%s: CEO yanıtı arşivli kayıt/proje içermez', async (route) => {
    const path = route.slice(4) + (QUERY[route]?.(archivedMarks) ?? '')
    const r = await w.ceo('GET', path)
    if (r.statusCode === 403) return // ajana özgü rota (inbox) CEO'ya kapalı
    expect(r.statusCode, `${route} ${r.body.slice(0, 200)}`).toBe(200)
    if (route === 'GET /refs') {
      // AC-4 istisnası (kayıt kimliğiyle açma): CEO'ya arşivli bağ anahtar+başlıkla, her biri `archived:true` ile döner (ayrıntı: explicit-open.test.ts).
      const items = (JSON.parse(r.body) as { items: Array<{ id: string; key: string; archived?: boolean }> }).items
      for (const it of items) if (archivedMarks.some((m) => m === it.id || m === it.key)) expect(it.archived, `${route}: ${it.key} bayraksız`).toBe(true)
      return
    }
    const text = r.body.toLowerCase()
    for (const m of archivedMarks) expect(text.includes(m.toLowerCase()), `${route} sızdırdı: ${m}`).toBe(false)
  })

  it.each(LISTS)('%s: ajan (tüm projeler) yanıtı arşivli kayıt/proje içermez', async (route) => {
    const path = route.slice(4) + (QUERY[route]?.(archivedMarks) ?? '')
    // yetkisiz (CEO-only) rotalara tekrar vuran token duraklatılır: her rota için yeni ajan
    const agent = await w.agent(`dev${++agentSeq}`, ['read'])
    const r = await agent.req('GET', path)
    if (r.statusCode === 403 || r.statusCode === 404) return // ajana kapalı rota (CEO-only): sızıntı yok (aşağıda yalnız gövde bakılır)
    expect(r.statusCode, `${route} ${r.body.slice(0, 200)}`).toBe(200)
    const text = r.body.toLowerCase()
    for (const m of archivedMarks) expect(text.includes(m.toLowerCase()), `${route} sızdırdı: ${m}`).toBe(false)
  })

  it('kontrol: canlı projenin kayıtları ve projesiz bildirim görünür kalır', async () => {
    const issues = await w.ceo('GET', '/issues?project=ZL')
    expect(issues.body).toContain(`${MARK} live issue`)
    const all = await w.ceo('GET', '/issues')
    expect(all.body).toContain(`${MARK} live issue`)
    expect(all.body).not.toContain(`${MARK} arch issue`)
    const notes = await w.ceo('GET', '/notifications?limit=100')
    expect(notes.body).toContain(`${MARK} projesiz bildirim`)
    expect(notes.body).toContain(`${MARK} live bildirim`)
    const found = await w.ceo('GET', `/search?q=${MARK}&limit=50`)
    expect(found.body).toContain(`${MARK} live issue`)
    const counters = await w.ceo('GET', '/counters')
    expect(counters.statusCode).toBe(200)
    expect(liveId).toBeTruthy()
    expect(archivedId).toBeTruthy()
  })
})

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PNG } from '../b3/env.js'
import { problem as rawProblem } from '../work/env.js'
import { bodySchema, buildWorld, diffSnap, formatEtag, gen, overrides, routesOf, snapshot, urlFor, type World } from './matrix-kit.js'
import { ROUTE_CLASSES } from './route-classes.js'

// spec-0018 AC-5 (REQ-6, K-2, K-7): `mutation` sınıflı HER rota arşivli projede CEO ve kapsamdaki ajanla 409 rule_violation/project_archived,
// satır değişmez; kapsam dışı ajan 404. Rota listesi `route-classes.ts`'ten gelir; testte olmayan rota için aşağıda yazılı gerekçe şarttır.

/** Elle atlananlar: gerekçe zorunlu. */
const SKIP: Record<string, string> = {
  'POST /answers::ack': 'ajanın kendi okuma imleci (agent_answer_cursor); proje kaydı yazmaz, arşivle ilgisiz',
  'POST /penpot/links': 'Penpot adresi ve sahte fetch ister; qa-round1-penpot.test.ts arşivli projede 409 ve satır değişmezliğini sınar (DOĞRULANDI: bekçi kaldırılınca kırmızı)',
  'DELETE /penpot/links/:id': 'bağlantı tohumu Penpot adresi ve sahte fetch ister; qa-round1-penpot.test.ts 409 ve satırın kaldığını sınar (DOĞRULANDI)',
  'POST /digests::generate': 'haftalık özet projesizdir (HO-<hafta> anahtarı; barındıran proje yalnız teknik) ve içeriği arşivli projeleri dışarıda bırakır: arşivli projeye yazma değildir, barındıran arşivlense de 409 beklenmez; audit-round.test.ts sınar',
  'POST /projects/:id/git/webhook': 'HMAC önce doğrulanır (S-07), imzasız istek 401; arşiv davranışı git-skip.test.ts (git modülünün sahibi)',
}

/** Boş gövdeli yanıt (örn. /start) JSON çözümlenmez. */
const problem = (r: Parameters<typeof rawProblem>[0]): { code?: string; subcode?: string } => (r.body ? rawProblem(r) : {})

let W: World
beforeAll(async () => {
  W = await buildWorld()
}, 180_000)
afterAll(async () => W?.w.close())

interface Req {
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  url: string
  body?: unknown
  upload?: { name: string; fields: Record<string, string> }
}

/** Rota başına istek(ler); varsayılan: openapi gövdesi + bağlam kimlikleri. */
function requests(key: string): Req[] {
  const [method, path] = key.split(' ') as [Req['method'], string]
  const ov = overrides(W)
  if (key === 'POST /sign/options') {
    return [
      { method, url: '/sign/options', body: { subjectType: 'spec', subjectId: W.ids.spec, versionN: 1 } },
      { method, url: '/sign/options', body: { subjectType: 'approval', subjectId: W.ids.approval, bind: { decision: 'approved' } } },
      { method, url: '/sign/options', body: { subjectType: 'decision', subjectId: W.ids.decision, bind: { action: 'accept', optionId: 'x' } } },
    ]
  }
  if (key === 'POST /files') return [{ method, url: '/files', upload: { name: 'a.png', fields: { kind: 'attachment', projectId: W.A.id } } }]
  if (key === 'POST /projects/:id/logo') return [{ method, url: `/projects/${W.A.id}/logo`, upload: { name: 'a.png', fields: {} } }]
  if (key === 'PUT /approval-policies/:kind') return [{ method, url: '/approval-policies/git_push', body: { mode: 'webauthn', project: W.A.id } }]
  const BODY: Record<string, unknown> = {
    'POST /diagrams/:id/pins': { nodeId: 'a', questionId: W.ids.question },
    'PATCH /projects/:id/states/:stateId': { wipLimit: 3 },
    'PUT /projects/:id/git/github': { githubRepo: 'owner/repo' },
    'POST /projects/:id/links': { label: 'L', url: 'https://example.org' },
    'POST /diagrams::from-compose': { projectId: W.A.id, yaml: 'services:\n  web:\n    image: nginx\n' },
    'POST /diagrams::from-drawio': { projectId: W.A.id, xml: '<mxfile><diagram><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="2" value="A" vertex="1" parent="1"><mxGeometry x="0" y="0" width="80" height="40" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>' },
    'POST /diagrams::from-template': { projectId: W.A.id, templateId: 'c4-baglam' },
    'POST /chat/record-channels': { recordType: 'question', recordId: W.ids.question },
    'POST /issues::bulk': { ids: [W.ids.issue], patch: { priority: 'high' }, ifVersions: { [W.ids.issue!]: 1 } },
    'POST /specs/:id/sign': { versionN: 1, bodyHash: 'a'.repeat(64) },
    'POST /documents::sync': { projectId: W.A.id, items: [{ sourcePath: 'docs/a.md', sourceSha: 'a'.repeat(40), title: 'A', body: '# a' }] },
    'POST /specs/:id/findings/:fid::close': { note: 'kapat' },
    'POST /specs/:id/gates': { gate: 'spec-critic' },
    'PATCH /specs/:id/lane': { lane: 2 },
    'PATCH /projects/:id': { title: 'Yeni ad' },
  }
  if (key === 'POST /agent/runner-runs' || key === 'POST /agent/runner-runs/start') {
    // işin kimliği arşivli projedeki gerçek iş olmalı (aksi hâlde hiçbir projeye ait değildir)
    const b = gen(bodySchema(key), ov) as Record<string, unknown>
    return [{ method, url: path, body: { ...b, itemKind: 'issue', itemId: W.ids.issue } }]
  }
  const url = urlFor(key, W)
  if (key in BODY) return [{ method, url, body: BODY[key] }]
  const schema = bodySchema(key)
  return [{ method, url, ...(schema && method !== 'DELETE' ? { body: gen(schema, ov) } : {}) }]
}

const AGENT_ONLY = new Set(['POST /agent/runner-runs', 'POST /agent/runner-runs/start'])

async function fire(who: 'ceo' | 'inA' | 'outB', r: Req) {
  const real = r.method === 'PATCH' && /^\/projects\/[^/]+$/.test(r.url) ? (await W.w.ceo('GET', r.url)).headers.etag : undefined
  const idMatch = /\/([0-9A-Za-z]{20,40})(?=[/:]|$)/.exec(r.url)
  const headers: Record<string, string> = { 'idempotency-key': `m-${who}-${Math.random().toString(36).slice(2, 14)}`, 'if-match': (real as string | undefined) ?? formatEtag(idMatch?.[1] ?? W.ids.issue!, 1) }
  const agent = who === 'inA' ? W.inA : who === 'outB' ? W.outB : undefined
  if (r.upload) {
    const f = { name: r.upload.name, data: PNG }
    return W.w.upload(r.url, f, r.upload.fields, agent)
  }
  if (agent) return agent.req(r.method, r.url, { ...(r.body !== undefined ? { body: r.body } : {}), headers })
  return W.w.ceo(r.method, r.url, { ...(r.body !== undefined ? { body: r.body } : {}), headers })
}

describe('AC-5 yazma matrisi: arşivli projede her mutasyon', () => {
  it('tohum hataları (rapor için)', () => {
    if (W.ids.seedErrors) console.warn(W.ids.seedErrors)
  })

  it('SKIP tablosundaki her satır gerçek bir mutation rotasıdır ve gerekçesi var', () => {
    for (const [k, why] of Object.entries(SKIP)) {
      expect(ROUTE_CLASSES[k]?.[0], k).toBe('mutation')
      expect(why.length, k).toBeGreaterThan(10)
    }
  })

  const keys = routesOf('mutation').filter((k) => !(k in SKIP))
  it.each(keys)('%s', async (key) => {
    const reqs = requests(key)
    for (const r of reqs) {
      expect(r.url, `${key}: tohum kimliği eksik`).not.toContain('MISSING')
      const before = snapshot(W.w)
      const ceo = await fire('ceo', r)
      if (AGENT_ONLY.has(key)) expect(ceo.statusCode, `CEO ${key}`).toBe(403)
      else expect([ceo.statusCode, ceo.statusCode === 409 ? problem(ceo).subcode : null], `CEO ${r.method} ${r.url} ${ceo.body.slice(0, 200)}`).toEqual([409, 'project_archived'])
      const inA = await fire('inA', r)
      let denied = false
      // CEO'ya özel eylemi ajan zaten yapamaz (403/401); yapabiliyorsa 409
      denied ||= [401, 403].includes(inA.statusCode)
      if (![401, 403].includes(inA.statusCode)) expect([inA.statusCode, problem(inA).subcode], `kapsamdaki ajan ${r.method} ${r.url} ${inA.body.slice(0, 200)}`).toEqual([409, 'project_archived'])
      const out = await fire('outB', r)
      denied ||= [401, 403].includes(out.statusCode)
      if (![401, 403].includes(out.statusCode)) expect(out.statusCode, `kapsam dışı ajan ${r.method} ${r.url} ${out.body.slice(0, 200)}`).toBe(404)
      // CEO'ya özel eyleme ajan çağrısı 403 + uyarı bildirimi yazar (proje satırı değil); yalnız o iki tablo hariç tutulur
      expect(diffSnap(before, snapshot(W.w)).filter((d) => !(denied && /^(notification|event_log):/.test(d))).join(' | '), `${key}: satır değişti`).toBe('')
    }
  })
})

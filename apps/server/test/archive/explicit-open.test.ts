import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PNG } from '../b3/env.js'
import { body, etagOf, problem } from '../work/env.js'
import { buildWorld, formatEtag, routesOf, urlFor, type World } from './matrix-kit.js'

// spec-0018 AC-4 (REQ-4, REQ-5, D-1, D-5): `single` sınıflı HER GET rotası arşivli projedeki kaydı CEO'ya verir (200), kapsamdaki ajana ve
// müşteri görünümüne 404 verir. İmza ve onay eylemleri CEO için bile 409 kalır. Başka projeden arşivli kayda bağlar: CEO anahtar+başlık+`archived:true`,
// ajan/müşteri: bağ yok. Rota listesi `route-classes.ts`'ten gelir.

/** Elle atlananlar: gerekçe zorunlu. Çoğu başka modülün sahibinin testidir; atlanan her satır "DOĞRULANMADI" sayılır. */
const SKIP: Record<string, string> = {
  'GET /files/:sha': 'sha kimliği tohum dünyada yok: aşağıdaki "dosya içeriği" testi arşivlemeden önce yükleyip ayrı sınar',
  'GET /digests/:id': 'özet barındıran proje canlıdır, kimlik tohum dünyada yok; qa-round1-penpot.test.ts barındıran projeyi arşivleyip CEO 200 ve ajan 403 sınar (DOĞRULANDI)',
  'GET /penpot/links/:id/thumbnail': 'Penpot adresi ve sahte fetch ister; qa-round1-penpot.test.ts arşivli projede CEO 200, kapsamdaki ajan 404 sınar (DOĞRULANDI)',
}

/** Zorunlu sorgu parametresi isteyen rotalar. */
const QUERY: Record<string, string> = {
  'GET /projects/:id/git/specs/file': '?path=specs/a.md',
}

let W: World
beforeAll(async () => {
  W = await buildWorld()
  const db = W.w.env.db
  // Müşteri görünümünde 404'ün nedeni "müşteriye kapalı" değil "arşivli" olsun: A projesi ve kayıtları müşteriye açık yapılır.
  db.prepare("UPDATE project SET visibility = 'customer' WHERE id = ?").run(W.A.id)
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((t) => t.name)
  for (const t of tables) {
    const cols = (db.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string }>).map((c) => c.name)
    if (cols.includes('project_id') && cols.includes('visibility')) db.prepare(`UPDATE ${t} SET visibility = 'customer' WHERE project_id = ?`).run(W.A.id)
  }
}, 180_000)
afterAll(async () => W?.w.close())

async function asCustomer<T>(f: () => Promise<T>): Promise<T> {
  expect((await W.w.ceo('PUT', '/me/customer-view', { body: { on: true } })).statusCode).toBe(200)
  try {
    return await f()
  } finally {
    expect((await W.w.ceo('PUT', '/me/customer-view', { body: { on: false } })).statusCode).toBe(200)
  }
}

const GIT_ROUTE = /\/git(\/|$)/

const urlOf = (key: string): string => {
  if (key === 'GET /records/:type/:id/chain') return `/records/question/${W.ids.question}/chain`
  return urlFor(key, W) + (QUERY[key] ?? '')
}

describe('AC-4 kayıt kimliğiyle açma: arşivli kayıt yalnız CEO', () => {
  const keys = routesOf('single').filter((k) => !(k in SKIP))

  it('SKIP satırları gerçek single rotasıdır ve gerekçelidir', () => {
    for (const [k, why] of Object.entries(SKIP)) {
      expect(routesOf('single'), k).toContain(k)
      expect(why.length).toBeGreaterThan(10)
    }
  })

  it.each(keys)('%s', async (key) => {
    const url = urlOf(key)
    expect(url, `${key}: tohum kimliği eksik`).not.toContain('MISSING')
    // `GET /projects/:id/git` bağlantısız proje için 404 verir (bağlantı kaydı yok); yalnız bu rota için arşivli test projesine bağlantı tohumlanır, sonra silinir (API sözleşmesi aynı;
    // alt rotalar bağlantı yokken 409 git_not_connected ile kayıt bulunduğunu gösterir ve değişmez).
    const seedGit = key === 'GET /projects/:id/git'
    if (seedGit) W.w.env.db.prepare("INSERT INTO git_connection (id, project_id, repo_path, created_at, updated_at) VALUES ('01GITCONN0000000000000000A', ?, '/nonexistent/repo', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')").run(W.A.id)
    const ceo = await W.w.ceo('GET', url).finally(() => {
      if (seedGit) W.w.env.db.prepare('DELETE FROM git_connection WHERE project_id = ?').run(W.A.id)
    })
    // CEO: 200; dış sistem kurulumu isteyen rota (git bağlantısı) için kayıt BULUNDU demektir (404 değil) ve 409 git_not_connected kabul edilir
    const okCeo = ceo.statusCode === 200 || (GIT_ROUTE.test(key) && ceo.statusCode === 409 && problem(ceo).subcode === 'git_not_connected')
    expect(okCeo, `CEO GET ${url} ${ceo.statusCode} ${ceo.body.slice(0, 200)}`).toBe(true)
    // Ajan: kayıt 404; yalnız-CEO rotada ajan zaten 401/403 alır (kayıt gövdesi dönmez). 200 asla.
    for (const [who, a] of [['kapsamdaki ajan', W.inA], ['kapsam dışı ajan', W.outB]] as const) {
      const r = await a.req('GET', url)
      expect([401, 403, 404], `${who} GET ${url} ${r.statusCode} ${r.body.slice(0, 160)}`).toContain(r.statusCode)
      expect(r.body, `${who} kayıt sızdırdı`).not.toContain(W.ids.question ?? 'yok')
    }
    const cust = await asCustomer(() => W.w.ceo('GET', url))
    expect(cust.statusCode, `müşteri görünümü GET ${url} ${cust.body.slice(0, 160)}`).toBe(404)
  })
})

describe('AC-4 dosya içeriği ve logo', () => {
  it('arşivli projenin ek ve logosu CEO için açılır; ajan ve müşteri 404; arşivli projeye yükleme 409', async () => {
    const w = W.w
    const up = async (path: string, fields: Record<string, string>) => w.upload(path, { name: 'a.png', data: PNG }, fields)
    // arşivden çıkar, yükle, tekrar arşivle (aynı CEO yolu)
    const patch = async (status: string) => {
      const cur = await w.ceo('GET', `/projects/${W.A.code}`)
      expect((await w.ceoMatch('PATCH', `/projects/${W.A.code}`, etagOf(cur), { status })).statusCode).toBe(200)
    }
    await patch('active')
    const att = await up('/files', { kind: 'attachment', projectId: W.A.id })
    expect(att.statusCode, att.body).toBe(201)
    const logo = await up(`/projects/${W.A.id}/logo`, {})
    expect(logo.statusCode, logo.body).toBe(200)
    const sha = (body(att).sha256 ?? body(att).sha) as string
    const logoSha = String(body(logo).logo).split('/').pop()!
    await patch('archived')
    for (const s of [sha, logoSha]) {
      expect((await w.ceo('GET', `/files/${s}`)).statusCode, `CEO /files/${s}`).toBe(200)
      expect([401, 403, 404], 'kapsamdaki ajan').toContain((await W.inA.req('GET', `/files/${s}`)).statusCode)
      expect([401, 403, 404], 'kapsam dışı ajan').toContain((await W.outB.req('GET', `/files/${s}`)).statusCode)
      expect((await asCustomer(() => w.ceo('GET', `/files/${s}`))).statusCode, 'müşteri görünümü').toBe(404)
    }
    const again = await up('/files', { kind: 'attachment', projectId: W.A.id })
    expect([again.statusCode, problem(again).subcode]).toEqual([409, 'project_archived'])
    const again2 = await up(`/projects/${W.A.id}/logo`, {})
    expect([again2.statusCode, problem(again2).subcode]).toEqual([409, 'project_archived'])
  })
})

describe('AC-4 imza ve onay eylemleri arşivde reddedilir', () => {
  it('CEO bile: onay kararı, spec imzası, imza meydan okuması 409 project_archived', async () => {
    const dec = await W.w.ceo('POST', `/approvals/${W.ids.approval}/decide`, { body: { decision: 'approved' }, headers: { 'if-match': formatEtag(W.ids.approval!, 1), 'idempotency-key': 'eo-dec-1' } })
    expect([dec.statusCode, problem(dec).subcode]).toEqual([409, 'project_archived'])
    const sign = await W.w.ceo('POST', `/specs/${W.ids.spec}/sign`, { body: { versionN: 1, bodyHash: 'a'.repeat(64) }, headers: { 'if-match': formatEtag(W.ids.spec!, 1), 'idempotency-key': 'eo-sign-1' } })
    expect([sign.statusCode, problem(sign).subcode]).toEqual([409, 'project_archived'])
    const nonces = (): number => (W.w.env.db.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE type='table' AND name LIKE '%nonce%'").get() as { c: number }).c
    const before = nonces()
    const opt = await W.w.ceo('POST', '/sign/options', { body: { subjectType: 'spec', subjectId: W.ids.spec, versionN: 1 }, headers: { 'idempotency-key': 'eo-opt-1' } })
    expect([opt.statusCode, problem(opt).subcode]).toEqual([409, 'project_archived'])
    expect(nonces()).toBe(before)
  })
})

describe('AC-4 başka projeden arşivli kayda bağlar', () => {
  it('tohum', () => {
    if (W.ids.seedErrors) console.warn(W.ids.seedErrors)
    expect(W.ids.seedErrors ?? '').toBe('')
  })

  it('GET /refs: CEO anahtar+başlık+archived:true alır; ajan ve müşteri görünümü bağı almaz', async () => {
    const ids = `${W.ids.issue},${W.ids.question},${W.ids.document}`
    const ceo = body<{ items: Array<{ id: string; key: string; title: string; archived?: boolean }> }>(await W.w.ceo('GET', `/refs?ids=${ids}`))
    expect(ceo.items.map((i) => i.id).sort()).toEqual([W.ids.issue!, W.ids.question!, W.ids.document!].sort())
    for (const i of ceo.items) expect([i.archived, i.key.length > 0, i.title.length > 0], i.id).toEqual([true, true, true])
    for (const a of [W.inA, W.outB]) {
      const r = await a.req('GET', `/refs?ids=${ids}`)
      expect(r.statusCode === 200 ? body<{ items: unknown[] }>(r).items : [], `ajan /refs ${r.statusCode}`).toEqual([])
    }
    const cust = await asCustomer(() => W.w.ceo('GET', `/refs?ids=${ids}`))
    expect(body<{ items: unknown[] }>(cust).items).toEqual([])
    // arşivsiz kayıtta bayrak yok
    const live = body<{ items: Array<{ archived?: boolean }> }>(await W.w.ceo('GET', `/refs?ids=${W.ids.issueB}`))
    expect(live.items).toHaveLength(1)
    expect(live.items[0]!.archived).toBeUndefined()
  })

  // İş ilişkileri yalnız aynı projede kurulabilir (422 other_project): projeler arası iş bağı yoktur; bağ yolları /refs ve belge `[[bağ]]`'dır.

  it('belge geri bağlantısı: B belgesine A (arşivli) belgesinden bağ CEO için archived:true; ajan için yok', async () => {
    const back = (r: { body: string }) => body<Array<{ id: string; key: string; title: string; archived?: boolean }>>(r as never)
    const ceo = back(await W.w.ceo('GET', `/documents/${W.idsB.document}/backlinks`))
    expect(ceo.find((x) => x.id === W.ids.document)).toMatchObject({ archived: true })
    const agent = await W.outB.req('GET', `/documents/${W.idsB.document}/backlinks`)
    expect([200, 401, 403, 404], `ajan ${agent.body.slice(0, 150)}`).toContain(agent.statusCode)
    expect(agent.body, 'ajan arşivli kaynak belgeyi görmemeli').not.toContain(W.ids.document!)
  })
})

describe('AC-4 liste: tek arşivli proje adlandırılınca CEO görür', () => {
  it('?project=A: CEO kayıtları görür; ?project=A,B ve ?project yok: gizli; ajan: boş', async () => {
    const list = async (who: 'ceo' | 'inA', q: string) => {
      const r = who === 'ceo' ? await W.w.ceo('GET', `/issues${q}`) : await W.inA.req('GET', `/issues${q}`)
      return (body<{ items: Array<{ id: string }> }>(r).items ?? []).map((i) => i.id)
    }
    expect(await list('ceo', `?project=${W.A.code}`)).toContain(W.ids.issue)
    expect(await list('ceo', `?project=${W.A.code},${W.B.code}`)).not.toContain(W.ids.issue)
    expect(await list('ceo', '')).not.toContain(W.ids.issue)
    expect(await list('inA', `?project=${W.A.code}`)).not.toContain(W.ids.issue)
    for (const path of ['/questions', '/decisions', '/specs', '/approvals', '/documents', '/diagrams']) {
      const one = body<{ items: Array<{ projectId?: string }> }>(await W.w.ceo('GET', `${path}?project=${W.A.code}`)).items
      expect(one.length, `${path}?project=A`).toBeGreaterThan(0)
      const none = body<{ items: Array<{ projectId?: string }> }>(await W.w.ceo('GET', `${path}?project=${W.A.code},${W.B.code}`)).items
      expect(none.some((i) => i.projectId === W.A.id), `${path}?project=A,B`).toBe(false)
    }
  })
})

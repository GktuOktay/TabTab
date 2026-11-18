import { afterEach, describe, expect, it } from 'vitest'
import { problem } from '../work/env.js'
import { body, etagOf, idemKey, recEnv, type RecEnv } from '../records/env.js'

// T-22 K-30 (denetim: tek ok satırı, red denied, no-op ve oturum eylemleri denetim dışı, salt eklemeli) ve K-31 (bağ üçlüleri).

let w: RecEnv
afterEach(async () => w?.close())

const auditCount = () => w.count('audit_event')

describe('T-22 K-30 denetim', () => {
  it('oturum eylemleri (müşteri görünümü, okundu işaretleme) ve okumalar denetim yazmaz; no-op PATCH yazmaz', async () => {
    w = await recEnv()
    const p = await w.project('AU')
    const i = await w.issue(p.id, { title: 'a' })
    const base = auditCount()
    expect((await w.ceo('PUT', '/me/customer-view', { body: { on: true } })).statusCode).toBeLessThan(300)
    expect((await w.ceo('PUT', '/me/customer-view', { body: { on: false } })).statusCode).toBeLessThan(300)
    expect((await w.ceo('POST', '/notifications:mark-read', { body: { all: true } })).statusCode).toBe(200)
    for (const path of ['/issues', `/issues/${i.id}`, '/projects', '/questions', '/specs', '/counters', '/notifications', '/audit']) expect((await w.ceo('GET', path)).statusCode, path).toBe(200)
    const noop = await w.ceoMatch('PATCH', `/issues/${i.id}`, `W/"${i.id}:1"`, { title: 'a' })
    expect(noop.statusCode).toBe(200)
    expect(body(noop).changed).toEqual([])
    expect(noop.headers['x-audit-id']).toBeUndefined()
    expect(auditCount()).toBe(base)
  })

  it('her başarılı yazma tek `ok` satırı (aktör, eylem, kayıt, önce/sonra); red `denied` satırı ve ana işlem geri alınsa da kalır', async () => {
    w = await recEnv()
    const p = await w.project('AB')
    const base = auditCount()
    const r = await w.ceo('POST', '/issues', { body: { projectId: p.id, title: 'yeni' } })
    expect(r.statusCode).toBe(201)
    const rows = w.env.auditRows('seq > ?', base)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ action: 'createIssue', result: 'ok', actor_kind: 'ceo', record_type: 'issue', record_id: body(r).id })
    expect(r.headers['x-audit-id']).toBe(rows[0]!.id)
    // Red: kural ihlali (spec imzasız) → `denied`; issue satırı değişmez (işlem geri alındı), denied kalır.
    const { spec } = await w.spec(p.id, 2)
    const blocked = await w.issue(p.id, { specRef: spec.id })
    const doing = p.states.find((s) => s.slug === 'doing')!.id
    const before = w.env.auditRows("result='denied'").length
    const d = await w.ceoMatch('PATCH', `/issues/${blocked.id}`, `W/"${blocked.id}:1"`, { stateId: doing })
    expect(d.statusCode).toBe(409)
    expect(w.env.db.prepare('SELECT status FROM issue WHERE id = ?').get(blocked.id)).toEqual({ status: 'backlog' })
    const denied = w.env.auditRows("result='denied'")
    expect(denied).toHaveLength(before + 1)
    expect(d.headers['x-audit-id']).toBe(denied.at(-1)!.id)
    // Sınıflandırma dışı redler (401, CSRF 403, 428) satır yazmaz.
    const n = auditCount()
    expect((await w.env.req('GET', '/issues')).statusCode).toBe(401)
    expect((await w.env.req('POST', '/issues', { session: w.session, csrf: false, body: { projectId: p.id, title: 'x' } })).statusCode).toBe(403)
    expect((await w.ceo('PATCH', `/issues/${blocked.id}`, { body: { title: 'y' } })).statusCode).toBe(428)
    expect(auditCount()).toBe(n)
  })

  it('salt eklemeli: UPDATE/DELETE denetim satırı tetikleyiciyle reddedilir; zincir geçerli ve kurcalama tespit edilir', async () => {
    w = await recEnv()
    const p = await w.project('AC')
    await w.issue(p.id)
    expect(() => w.env.db.prepare("UPDATE audit_event SET summary = 'x' WHERE seq = 1").run()).toThrow()
    expect(() => w.env.db.prepare('DELETE FROM audit_event WHERE seq = 1').run()).toThrow()
    expect(body(await w.ceo('GET', '/audit/verify'))).toMatchObject({ ok: true })
    const chain = w.env.auditRows().map((r) => r as Record<string, any>) // eslint-disable-line @typescript-eslint/no-explicit-any
    for (let i = 1; i < chain.length; i++) expect(chain[i]!.prev_hash).toBe(chain[i - 1]!.hash)
  })

  it('K-30: ajan eylemi denetimde ajan + token ile; ajan idempotent tekrarı ikinci satır yazmaz', async () => {
    w = await recEnv()
    const p = await w.project('AD')
    const a = await w.agent('maker', ['read', 'write:issues'])
    const key = idemKey()
    const mk = () => a.req('POST', '/issues', { body: { projectId: p.id, title: 'x' }, headers: { 'idempotency-key': key } })
    const first = await mk()
    const again = await mk()
    expect([first.statusCode, again.statusCode]).toEqual([201, 201])
    expect(body(again).id).toBe(body(first).id)
    const rows = w.env.auditRows("action='createIssue'")
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ actor_kind: 'agent', actor_id: 'maker', token_id: a.tokenId })
  })
})

describe('T-22 K-31 bağ üçlüleri', () => {
  it('yalnız izinli (from_type, to_type, kind) üçlüleri yazılır: answers, derives, implements, supersedes, relates; hepsi akışlarla üretilir', async () => {
    w = await recEnv()
    const p = await w.project('LK')
    const { spec } = await w.spec(p.id, 2) // answers + derives
    const i1 = await w.issue(p.id, { specRef: spec.id }) // implements
    const i2 = await w.issue(p.id)
    const rel = await w.ceo('POST', `/issues/${i1.id}/relations`, { body: { type: 'relates', targetId: i2.id } })
    expect(rel.statusCode, rel.body).toBe(201)
    // supersedes: kabul edilmiş kararın yerini al (C+W)
    const dec = w.env.db.prepare("SELECT id FROM decision WHERE status='accepted' LIMIT 1").get() as { id: string }
    const next = { title: 'Yeni karar', context: 'bağlam', options: [{ label: 'x', summary: 's' }] }
    const sig = await w.signedFor({ subjectType: 'decision', subjectId: dec.id, bind: { action: 'supersede', ...next } })
    const sup = await w.ceoMatch('POST', `/decisions/${dec.id}:supersede`, etagOf(await w.ceo('GET', `/decisions/${dec.id}`)), { ...next, ...sig })
    expect(sup.statusCode, sup.body).toBe(201)
    const triples = w.env.db.prepare('SELECT DISTINCT from_type, to_type, kind FROM record_link ORDER BY 1,2,3').all() as Array<{ from_type: string; to_type: string; kind: string }>
    const allowed = new Set(['question|decision|answers', 'decision|spec|derives', 'spec|issue|implements', 'decision|decision|supersedes', 'issue|issue|relates', 'issue|issue|blocks', 'issue|issue|blocked_by', 'issue|issue|duplicate'])
    for (const t of triples) expect(allowed.has(`${t.from_type}|${t.to_type}|${t.kind}`), JSON.stringify(t)).toBe(true)
    const got = new Set(triples.map((t) => `${t.from_type}|${t.to_type}|${t.kind}`))
    for (const must of ['question|decision|answers', 'decision|spec|derives', 'spec|issue|implements', 'decision|decision|supersedes']) expect(got.has(must), must).toBe(true)
    // API'den keyfi üçlü yazılamaz: bağ uçları yalnız `relations` (iş→iş); tür/hedef dışı 422/404
    const bad = await w.ceo('POST', `/issues/${i1.id}/relations`, { body: { type: 'derives', targetId: i2.id } })
    expect([bad.statusCode, problem(bad).code]).toEqual([422, 'validation_failed'])
    expect((await w.ceo('POST', `/issues/${i1.id}/relations`, { body: { type: 'relates', targetId: spec.id } })).statusCode).toBeGreaterThanOrEqual(400)
  })
})


import { afterEach, describe, expect, it } from 'vitest'
import { problem } from '../work/env.js'
import { body, etagOf, idemKey, recEnv, type Json, type RecEnv } from './env.js'

let w: RecEnv
afterEach(async () => w?.close())

const row = (table: string, where: string, ...args: unknown[]) => w.env.db.prepare(`SELECT * FROM ${table} WHERE ${where}`).get(...args) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

describe('T-21 beklenenler (K-28)', () => {
  it('CEO ve ajan ekler (anahtar SR-B<n>, `beklenen` bildirimi, sayaç); issueId aynı projede olmalı; listeleme/süzme; kapsam', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const q = await w.project('IA')
    const a = await w.agent('analyst', ['read', 'write:issues'])
    const i = await w.issue(p.id)
    const other = await w.issue(q.id)
    const input = { projectId: p.id, title: 'Arşivi gönder', description: 'CEO gönderecek', how: 'e-posta' }
    expect((await a.req('POST', '/expectations', { body: input })).statusCode).toBe(428)
    const r = await a.req('POST', '/expectations', { body: { ...input, issueId: i.id }, headers: { 'idempotency-key': idemKey() } })
    expect(r.statusCode, r.body).toBe(201)
    expect(body(r)).toMatchObject({ key: 'SR-B1' })
    expect(r.headers['x-audit-id']).toBeTruthy()
    expect(w.env.db.prepare("SELECT kind, urgent, visibility FROM notification WHERE kind='beklenen'").all()).toEqual([{ kind: 'beklenen', urgent: 0, visibility: 'internal' }])
    expect(body(await w.ceo('POST', '/expectations', { body: input })).key).toBe('SR-B2')
    const bad = await w.ceo('POST', '/expectations', { body: { ...input, issueId: other.id } })
    expect([bad.statusCode, problem(bad).code]).toEqual([422, 'validation_failed'])
    expect((await w.ceo('POST', '/expectations', { body: { ...input, title: ' ' } })).statusCode).toBe(422)
    expect(body(await w.ceo('GET', '/counters')).expectations).toBe(2)
    const list = body(await w.ceo('GET', '/expectations?f.status=open'))
    expect(list.total).toBe(2)
    expect(list.items.find((e: Json) => e.key === 'SR-B1')).toMatchObject({ status: 'open', kind: 'engel', issueId: i.id, description: 'CEO gönderecek', how: 'e-posta', doneAt: null })
    const ro = await w.agent('reader', ['read'])
    expect((await ro.req('POST', '/expectations', { body: input, headers: { 'idempotency-key': idemKey() } })).statusCode).toBe(403)
    expect(body(await ro.req('GET', '/expectations')).total).toBe(2)
  })

  it('kapatma yalnız CEO: If-Match zorunlu, not isteğe bağlı, ikinci kapatma 409, ajan 403 + denied; bildirim okundu; sayaç düşer', async () => {
    w = await recEnv()
    const p = await w.project()
    const a = await w.agent('analyst', ['read', 'write:issues'])
    const ex = body(await w.ceo('POST', '/expectations', { body: { projectId: p.id, title: 'İş', description: 'd' } }))
    const g = await w.ceo('GET', '/expectations')
    const etag = `W/"${ex.id}:1"`
    expect(body(g).items).toHaveLength(1)
    const ag = await a.req('POST', `/expectations/${ex.id}:complete`, { body: {}, headers: { 'if-match': etag } })
    expect([ag.statusCode, problem(ag).code]).toEqual([403, 'agent_not_allowed'])
    expect(w.env.auditRows("action='completeExpectation' AND result='denied'")[0]).toMatchObject({ actor_kind: 'agent', token_id: a.tokenId })
    expect((await w.ceo('POST', `/expectations/${ex.id}:complete`, { body: {} })).statusCode).toBe(428)
    const r = await w.ceoMatch('POST', `/expectations/${ex.id}:complete`, etag, { note: 'yaptım' })
    expect(r.statusCode, r.body).toBe(200)
    expect(body(r)).toMatchObject({ status: 'done', note: 'yaptım', rowVersion: 2 })
    expect(body(r).doneAt).toBeTruthy()
    expect(w.count('notification', "kind='beklenen' AND read_at IS NOT NULL")).toBe(1)
    expect(body(await w.ceo('GET', '/counters')).expectations).toBe(0)
    const again = await w.ceoMatch('POST', `/expectations/${ex.id}:complete`, etagOf(r), {})
    expect([again.statusCode, problem(again).subcode]).toEqual([409, 'wrong_stage'])
    const noNote = body(await w.ceo('POST', '/expectations', { body: { projectId: p.id, title: 'İş2', description: 'd' } }))
    expect((await w.ceoMatch('POST', `/expectations/${noNote.id}:complete`, `W/"${noNote.id}:1"`, {})).statusCode).toBe(200)
  })
})

describe('T-21 bildirim ve sayaç', () => {
  it('liste: biçim, unread/kind süzmesi, sayfalama (imleç), total; mark-read (ids, all, project); okunduktan sonra sayaç', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const q = await w.project('IA')
    const mkQ = (projectId: string, title: string) => w.ceo('POST', '/questions', { body: { projectId, title } })
    await mkQ(p.id, 'bir')
    await mkQ(p.id, 'iki')
    await mkQ(q.id, 'üç')
    await w.ceo('POST', '/expectations', { body: { projectId: p.id, title: 'iş', description: 'd' } })
    const all = body(await w.ceo('GET', '/notifications'))
    expect(all.total).toBe(4)
    expect(all.items[0]).toMatchObject({ kind: 'bildirim', title: 'Yeni iş sende: iş', projectId: p.id, visibility: 'internal', read: false, urgent: false, tone: 'info', to: '/beklenenler' })
    expect(all.items.filter((n: Json) => n.kind === 'soru')).toHaveLength(3)
    expect(body(await w.ceo('GET', '/notifications?kind=soru')).total).toBe(3)
    expect(body(await w.ceo('GET', '/notifications?kind=bildirim')).total).toBe(1)
    const pg1 = body(await w.ceo('GET', '/notifications?limit=3'))
    expect([pg1.items.length, pg1.total]).toEqual([3, 4])
    const pg2 = body(await w.ceo('GET', `/notifications?limit=3&cursor=${pg1.nextCursor}`))
    expect(pg2.items).toHaveLength(1)
    expect(pg2.nextCursor).toBeNull()
    expect(new Set([...pg1.items, ...pg2.items].map((n: Json) => n.id)).size).toBe(4)
    expect((await w.ceo('GET', '/notifications?cursor=bozuk!')).statusCode).toBe(400)
    const one = await w.ceo('POST', '/notifications:mark-read', { body: { ids: [all.items[0].id] } })
    expect(body(one)).toEqual({ count: 1 })
    expect(body(await w.ceo('GET', '/notifications?unread=true')).total).toBe(3)
    expect(body(await w.ceo('POST', '/notifications:mark-read', { body: { all: true, project: q.id } }))).toEqual({ count: 1 })
    expect(body(await w.ceo('GET', '/counters')).notifications).toBe(2)
    expect(body(await w.ceo('POST', '/notifications:mark-read', { body: { all: true } }))).toEqual({ count: 2 })
    expect(body(await w.ceo('GET', '/counters')).notifications).toBe(0)
    expect(body(await w.ceo('POST', '/notifications:mark-read', { body: { all: true } }))).toEqual({ count: 0 })
    expect((await w.ceo('POST', '/notifications:mark-read', { body: { ids: [] } })).statusCode).toBe(422)
    expect(w.env.auditRows("(action LIKE 'mark%' OR action LIKE 'read%') AND result = 'ok'")).toHaveLength(0) // okundu işaretleme denetim dışı (K-30)
  })

  it('ajan: yalnız token projeleri (`*` bildirimde geçersiz), okundu durumu yok; okundu işaretleyemez (403 agent_not_allowed); sayaç yalnız CEO', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const q = await w.project('IA')
    await w.ceo('POST', '/questions', { body: { projectId: p.id, title: 'bir' } })
    await w.ceo('POST', '/questions', { body: { projectId: q.id, title: 'iki' } })
    await w.ceo('POST', '/notifications:mark-read', { body: { all: true, project: p.id } })
    const star = await w.agent('star', ['read'], ['*'])
    const scoped = await w.agent('scoped', ['read'], [p.id])
    expect(body(await star.req('GET', '/notifications')).total).toBe(0)
    const s = body(await scoped.req('GET', '/notifications'))
    expect(s.total).toBe(1)
    expect(s.items[0]).toMatchObject({ projectId: p.id, read: false }) // CEO okudu; ajan görünümünde okundu durumu yok
    const m = await scoped.req('POST', '/notifications:mark-read', { body: { all: true } })
    expect([m.statusCode, problem(m).code]).toEqual([403, 'agent_not_allowed'])
    expect((await scoped.req('GET', '/counters')).statusCode).toBe(403)
  })
})

describe('T-21 denetim ve zincir doğrulaması', () => {
  it('GET /audit: yeniden eskiye, süzgeçler (record, actor, action, result, from/to), sayfalama; ajan yalnız kendi satırları; müşteri görünümünde 404', async () => {
    w = await recEnv()
    const p = await w.project()
    const a = await w.agent('analyst', ['read', 'write:issues', 'write:questions'])
    const i = await w.issue(p.id)
    await a.req('POST', '/questions', { body: { projectId: p.id, title: 'x' }, headers: { 'idempotency-key': idemKey() } })
    await a.req('POST', '/questions/SR-S1/answer', { body: { custom: 'x' }, headers: { 'if-match': 'W/"x:1"' } }) // 403 denied
    const all = body(await w.ceo('GET', '/audit?limit=200'))
    expect(all.items[0].seq).toBeGreaterThan(all.items.at(-1).seq)
    expect(all.items[0]).toMatchObject({ actor: expect.any(String), action: expect.any(String), summary: expect.any(String), result: expect.stringMatching(/ok|denied/) })
    expect(all.items.find((x: Json) => x.result === 'ok').reason).toBeNull()
    expect(body(await w.ceo('GET', '/audit?result=denied')).items.map((x: Json) => x.action)).toContain('answerQuestion')
    expect(body(await w.ceo('GET', '/audit?action=createIssue')).items.every((x: Json) => x.action === 'createIssue')).toBe(true)
    expect(body(await w.ceo('GET', `/audit?record=issue:${i.id}`)).total).toBeGreaterThanOrEqual(1)
    expect(body(await w.ceo('GET', '/audit?actor=analyst')).items.every((x: Json) => x.actor === 'analyst')).toBe(true)
    expect(body(await w.ceo('GET', '/audit?from=2999-01-01T00:00:00.000Z')).total).toBe(0)
    const pg = body(await w.ceo('GET', '/audit?limit=2'))
    expect(pg.items).toHaveLength(2)
    expect(body(await w.ceo('GET', `/audit?limit=2&cursor=${pg.nextCursor}`)).items[0].seq).toBeLessThan(pg.items[1].seq)
    const own = body(await a.req('GET', '/audit?limit=200'))
    expect(own.items.length).toBeGreaterThan(0)
    expect(own.items.every((x: Json) => x.actor === 'analyst')).toBe(true)
    expect(body(await a.req('GET', '/audit?actor=ceo&limit=200')).items.every((x: Json) => x.actor === 'analyst')).toBe(true) // başkasının satırı süzgeçle de görünmez
    await w.ceo('PUT', '/me/customer-view', { body: { on: true } })
    expect((await w.ceo('GET', '/audit')).statusCode).toBe(404)
    expect((await w.ceo('GET', '/audit/verify')).statusCode).toBe(404)
  })

  it('GET /audit/verify: ok + checked + lastAnchor; kurcalanmış satır `ok:false, brokenAtSeq`; ajan 403 agent_not_allowed', async () => {
    w = await recEnv()
    const p = await w.project()
    await w.issue(p.id)
    w.env.audit.periodicAnchor()
    const v = body(await w.ceo('GET', '/audit/verify'))
    expect(v).toMatchObject({ ok: true, checked: expect.any(Number) })
    expect(v.checked).toBeGreaterThanOrEqual(2)
    expect(v.lastAnchor).toMatchObject({ seq: v.checked })
    const a = await w.agent('analyst', ['read'])
    const r = await a.req('GET', '/audit/verify')
    expect([r.statusCode, problem(r).code]).toEqual([403, 'agent_not_allowed'])
    w.env.db.exec('DROP TRIGGER audit_no_update')
    w.env.db.prepare("UPDATE audit_event SET summary = 'kurcalandı' WHERE seq = 2").run()
    const bad = body(await w.ceo('GET', '/audit/verify'))
    expect(bad).toMatchObject({ ok: false, brokenAtSeq: 2 })
  })

  it('GET /records/{type}/{id}/chain: soru → karar → spec → iş zinciri (düğüm + kenar, derinlik ≤ 8); görünmeyen düğüm ve kenar yok; yok 404', async () => {
    w = await recEnv()
    const p = await w.project()
    const { spec } = await w.spec(p.id, 1)
    const issue = await w.issue(p.id, { specRef: spec.id })
    const chain = body(await w.ceo('GET', `/records/spec/${spec.key}/chain`))
    const kinds = chain.edges.map((e: Json) => e.kind).sort()
    expect(kinds).toEqual(['answers', 'derives', 'implements'])
    expect(chain.nodes.map((n: Json) => n.type).sort()).toEqual(['decision', 'issue', 'question', 'spec'])
    expect(chain.nodes.find((n: Json) => n.type === 'issue')).toMatchObject({ id: issue.id, key: issue.key, status: 'backlog' })
    expect(chain.edges.find((e: Json) => e.kind === 'implements')).toEqual({ from: spec.id, to: issue.id, kind: 'implements' })
    expect(body(await w.ceo('GET', `/records/issues/${issue.id}/chain`)).nodes).toHaveLength(4)
    expect((await w.ceo('GET', '/records/spec/spec-9999/chain')).statusCode).toBe(404)
    expect((await w.ceo('GET', '/records/risk/x/chain')).statusCode).toBe(404)
    const scoped = await w.agent('scoped', ['read'], ['ZZ'])
    expect((await scoped.req('GET', `/records/spec/${spec.id}/chain`)).statusCode).toBe(404)
  })
})

describe('T-21 görünürlük ucu (K-33) ve müşteri görünümü (KA-7)', () => {
  it('PATCH /{tür}/{id}/visibility: yalnız CEO (ajan 403 + denied), If-Match zorunlu, no-op denetimsiz, ETag; iç\'e düşünce yorum ve bildirim iç olur', async () => {
    w = await recEnv()
    const p = await w.project()
    const a = await w.agent('analyst', ['read', 'write:issues', 'write:questions', 'write:comments'])
    const q = body(await w.ceo('POST', '/questions', { body: { projectId: p.id, title: 'soru' } }))
    const url = `/questions/${q.id}/visibility`
    const ag = await a.req('PATCH', url, { body: { visibility: 'customer' }, headers: { 'if-match': `W/"${q.id}:1"` } })
    expect([ag.statusCode, problem(ag).code]).toEqual([403, 'agent_not_allowed'])
    expect(w.env.auditRows("action='setVisibility' AND result='denied'")).toHaveLength(1)
    expect((await w.ceo('PATCH', url, { body: { visibility: 'customer' } })).statusCode).toBe(428)
    expect((await w.ceo('PATCH', url, { body: { visibility: 'public' } , headers: { 'if-match': `W/"${q.id}:1"` } })).statusCode).toBe(422)
    const r = await w.ceoMatch('PATCH', url, `W/"${q.id}:1"`, { visibility: 'customer' })
    expect(r.statusCode, r.body).toBe(200)
    expect(body(r)).toEqual({ id: q.id, visibility: 'customer', rowVersion: 2 })
    expect(etagOf(r)).toBe(`W/"${q.id}:2"`)
    const audits = w.env.auditRows("action='setVisibility' AND result='ok'")
    expect(audits).toHaveLength(1)
    const noop = await w.ceoMatch('PATCH', url, etagOf(r), { visibility: 'customer' })
    expect(noop.statusCode).toBe(200)
    expect(w.env.auditRows("action='setVisibility' AND result='ok'")).toHaveLength(1)
    await w.ceo('POST', `/questions/${q.id}/comments`, { body: { text: 'müşteriye açık' } })
    expect(row('comment', "text = 'müşteriye açık'").visibility).toBe('customer')
    const back = await w.ceoMatch('PATCH', url, etagOf(r), { visibility: 'internal' })
    expect(back.statusCode).toBe(200)
    expect(row('comment', "text = 'müşteriye açık'").visibility).toBe('internal')
    // diğer türler
    const i = await w.issue(p.id)
    expect((await w.ceoMatch('PATCH', `/issues/${i.id}/visibility`, `W/"${i.id}:1"`, { visibility: 'customer' })).statusCode).toBe(200)
    expect((await w.ceoMatch('PATCH', `/projects/${p.id}/visibility`, `W/"${p.id}:1"`, { visibility: 'customer' })).statusCode).toBe(200)
    expect((await w.ceoMatch('PATCH', `/questions/SR-S99/visibility`, `W/"${q.id}:1"`, { visibility: 'customer' })).statusCode).toBe(404)
  })

  it('KA-7: müşteri görünümünde iç kayıt (liste, total, sayaç, bildirim, zincir, detay 404) ve iç başlık sızmaz; müşteri-görünür kayıtta iç spec `spec_pending`; yazma 403 customer_view_readonly', async () => {
    w = await recEnv()
    const p = await w.project()
    await w.ceoMatch('PATCH', `/projects/${p.id}/visibility`, `W/"${p.id}:1"`, { visibility: 'customer' })
    const mkQ = async (title: string, vis: 'internal' | 'customer') => {
      const q = body(await w.ceo('POST', '/questions', { body: { projectId: p.id, title } }))
      if (vis === 'customer') await w.ceoMatch('PATCH', `/questions/${q.id}/visibility`, `W/"${q.id}:1"`, { visibility: 'customer' })
      return q
    }
    const secret = await mkQ('GİZLİ iç soru', 'internal')
    const open = await mkQ('Müşteriye açık soru', 'customer')
    const { spec } = await w.spec(p.id, 1)
    const secretSpec = spec
    const openIssue = await w.issue(p.id, { title: 'Açık iş', specRef: secretSpec.id, status: 'todo' })
    await w.ceoMatch('PATCH', `/issues/${openIssue.id}/visibility`, `W/"${openIssue.id}:1"`, { visibility: 'customer' })
    await w.ceo('PUT', '/me/customer-view', { body: { on: true } })
    const dump = async (path: string) => { const r = await w.ceo('GET', path); return { status: r.statusCode, text: r.body } }
    const list = body(await w.ceo('GET', '/questions'))
    expect(list.items.map((x: Json) => x.title)).toEqual(['Müşteriye açık soru'])
    expect(list.total).toBe(1) // iç kayıt sayısı sızmaz
    expect((await w.ceo('GET', `/questions/${secret.id}`)).statusCode).toBe(404)
    expect((await w.ceo('GET', `/records/question/${secret.id}/chain`)).statusCode).toBe(404)
    const c = body(await w.ceo('GET', '/counters'))
    expect(c.questions).toBe(1)
    expect(c.approvals).toBe(0) // iç imza onayı yok (spec taslakta); iç kayıt sayılmaz
    const nots = body(await w.ceo('GET', '/notifications'))
    expect(nots.items.every((n: Json) => n.visibility === 'customer')).toBe(true)
    expect(JSON.stringify(nots)).not.toContain('GİZLİ')
    for (const path of ['/specs', '/questions?f.status=open', `/issues?f.q=${encodeURIComponent('GİZLİ')}`, '/decisions', '/approvals', '/expectations']) {
      const d = await dump(path)
      expect(d.status, path).toBe(200)
      expect(d.text, path).not.toContain('GİZLİ')
    }
    expect(body(await w.ceo('GET', '/specs')).total).toBe(0) // spec iç
    const ij = body(await w.ceo('GET', `/issues/${openIssue.id}`))
    expect(ij.specRef).toBe('spec_pending') // iç spec anahtarı sızmaz
    expect(JSON.stringify(ij)).not.toContain('spec-0001')
    const err = await w.ceo('GET', `/specs/${secretSpec.id}`)
    expect(err.statusCode).toBe(404)
    expect(err.body).not.toContain('spec-0001')
    const cv = await w.ceo('POST', '/questions', { body: { projectId: p.id, title: 'x' } })
    expect([cv.statusCode, problem(cv).code]).toEqual([403, 'customer_view_readonly'])
    const stale = await w.ceoMatch('PATCH', `/issues/${openIssue.id}`, `W/"${openIssue.id}:9"`, { title: 'x' })
    expect(stale.statusCode).toBe(403) // yazma müşteri görünümünde 403; gövde kayıt içermez
    expect(stale.body).not.toContain('Açık iş')
    expect((await w.ceo('GET', '/agents')).statusCode).toBe(404)
    void open
  })

  it('müşteri görünümü sayaçları ve bildirimleri: iç soru bildirimi ve onay sayacı müşteri görünümünde yok', async () => {
    w = await recEnv()
    const p = await w.project()
    const { spec } = await w.spec(p.id, 1)
    await w.submit(spec.id) // iç imza onayı + urgent iç bildirim
    expect(body(await w.ceo('GET', '/counters'))).toMatchObject({ approvals: 1 })
    await w.ceo('PUT', '/me/customer-view', { body: { on: true } })
    expect(body(await w.ceo('GET', '/counters'))).toEqual({ questions: 0, approvals: 0, expectations: 0, notifications: 0 })
    expect(body(await w.ceo('GET', '/notifications')).total).toBe(0)
    expect(body(await w.ceo('GET', '/approvals')).total).toBe(0)
  })
})

describe('T-21 salt okunur kayıtlar ve /me', () => {
  it('goals, requirements, risks, deliveries, reports: boş sayfa (B1 salt okunur); kapsamsız ajan 403; süzgeç şeması strict', async () => {
    w = await recEnv()
    const a = await w.agent('reader', ['read'])
    const n = await w.agent('nothing', ['write:issues'])
    for (const path of ['goals', 'requirements', 'risks', 'deliveries', 'reports']) {
      expect(body(await w.ceo('GET', `/${path}`)), path).toEqual({ items: [], nextCursor: null, total: 0 })
      expect((await a.req('GET', `/${path}`)).statusCode, path).toBe(200)
      expect((await n.req('GET', `/${path}`)).statusCode, path).toBe(403)
    }
    expect((await w.ceo('GET', '/goals?x=1')).statusCode).toBe(422)
  })

  it('GET /me yeni csrfToken döner: yenisi çalışır, eskisi 403 csrf; token yenilemesi sayfa yenilemede oturumu korur', async () => {
    w = await recEnv()
    const p = await w.project()
    const me = body(await w.ceo('GET', '/me'))
    expect(me).toMatchObject({ kind: 'ceo', customerView: false, csrfToken: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) })
    const old = w.session.csrf
    expect(me.csrfToken).not.toBe(old)
    const stale = await w.ceo('POST', '/questions', { body: { projectId: p.id, title: 'x' } })
    expect([stale.statusCode, problem(stale).code]).toEqual([403, 'csrf'])
    w.session.csrf = me.csrfToken
    expect((await w.ceo('POST', '/questions', { body: { projectId: p.id, title: 'x' } })).statusCode).toBe(201)
    const a = await w.agent('agent-x', ['read'])
    expect(body(await a.req('GET', '/me'))).not.toHaveProperty('csrfToken')
  })
})

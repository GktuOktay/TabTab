import { afterEach, describe, expect, it } from 'vitest'
import { asSystem } from '../helpers.js'
import { ALL_SCOPES, call, mcpEnv, type McpEnv } from '../mcp/env.js'

// WP-4 (F-102, F-103, F-64): ajan iş alımı + kilit. Gerçek SQLite + gerçek MCP taşıması.
let m: McpEnv
afterEach(async () => m?.close())

const todo = (p: { id: string }, title: string, priority = 'none', over: Record<string, unknown> = {}) => m.issue(p.id, { title, status: 'todo', priority, ...over })

describe('list_available_work + claim_issue', () => {
  it('öncelik sırasıyla listeler; alınan iş başkasının listesinden düşer; ikinci ajan alamaz (claim_conflict)', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const low = await todo(p, 'düşük', 'low')
    const urgent = await todo(p, 'acil', 'urgent')
    const high = await todo(p, 'yüksek', 'high')
    await m.issue(p.id, { title: 'backlog', status: 'backlog' })
    const a = await m.client((await m.agent('dev-a', ALL_SCOPES)).token)
    const b = await m.client((await m.agent('dev-b', ALL_SCOPES)).token)

    const list = await call(a, 'list_available_work', {})
    expect(list.isError, JSON.stringify(list.s)).toBe(false)
    expect(list.s.items.map((i: { key: string }) => i.key)).toEqual([urgent.key, high.key, low.key])
    expect(list.s.items[0].untrusted.title).toBe('acil')

    const got = await call(a, 'claim_issue', { issue: urgent.key })
    expect(got.isError, JSON.stringify(got.s)).toBe(false)
    expect(got.s).toMatchObject({ issueKey: urgent.key, agentId: 'dev-a', renewed: false, ttlSeconds: 900 })

    const other = await call(b, 'claim_issue', { issue: urgent.id })
    expect(other.s).toMatchObject({ code: 'rule_violation', subcode: 'claim_conflict', status: 409 })
    expect((await call(b, 'list_available_work', {})).s.items.map((i: { key: string }) => i.key)).toEqual([high.key, low.key])
    // aynı ajan yeniden alırsa kira uzar (idempotent)
    expect((await call(a, 'claim_issue', { issue: urgent.key })).s).toMatchObject({ claimId: got.s.claimId, renewed: true })
  })

  it('yarış: iki ajan aynı işi aynı anda alır → yalnız biri kazanır', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const issue = await todo(p, 'çekişmeli', 'high')
    const clients = await Promise.all(['dev-a', 'dev-b', 'dev-c', 'dev-d'].map(async (id) => m.client((await m.agent(id, ALL_SCOPES)).token)))
    const results = await Promise.all(clients.map((c) => call(c, 'claim_issue', { issue: issue.key })))
    const winners = results.filter((r) => !r.isError)
    expect(winners).toHaveLength(1)
    for (const r of results.filter((x) => x.isError)) expect(r.s).toMatchObject({ code: 'rule_violation', subcode: 'claim_conflict' })
    expect(m.count('issue_claim', 'issue_id = ? AND released_at IS NULL', issue.id)).toBe(1)
  })

  it('ajan başına etkin kilit sınırı (varsayılan 1) ve CEO ayarı', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const i1 = await todo(p, 'bir')
    const i2 = await todo(p, 'iki')
    const a = await m.client((await m.agent('dev-a', ALL_SCOPES)).token)
    expect((await call(a, 'claim_issue', { issue: i1.key })).isError).toBe(false)
    expect((await call(a, 'claim_issue', { issue: i2.key })).s).toMatchObject({ code: 'rule_violation', subcode: 'claim_limit' })
    const r = await m.ceo('PATCH', '/agent-work/settings', { body: { maxActiveClaims: 2 } })
    expect(r.statusCode, r.body).toBe(200)
    expect(r.json()).toMatchObject({ maxActiveClaims: 2, defaultTtlSeconds: 900 })
    expect((await call(a, 'claim_issue', { issue: i2.key })).isError).toBe(false)
  })

  it('engelli iş ve imzasız spec\'e bağlı iş alınamaz; listede görünmez', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const { spec } = await m.spec(p.id, 1)
    const bound = await m.issue(p.id, { title: 'spec bağlı', status: 'todo', specRef: spec.id })
    expect(bound.status).toBe('blocked')
    const manual = await m.issue(p.id, { title: 'engelli', status: 'blocked' })
    const ok = await todo(p, 'serbest')
    const a = await m.client((await m.agent('dev-a', ALL_SCOPES)).token)
    expect((await call(a, 'list_available_work', {})).s.items.map((i: { key: string }) => i.key)).toEqual([ok.key])
    expect((await call(a, 'claim_issue', { issue: bound.key })).s).toMatchObject({ code: 'rule_violation', subcode: 'claim_unavailable' })
    expect((await call(a, 'claim_issue', { issue: manual.key })).s).toMatchObject({ code: 'rule_violation', subcode: 'claim_unavailable' })
    expect(m.count('issue_claim')).toBe(0)
  })

  it('kapsam: ajan yalnız kendi projelerindeki işi alır (diğeri not_found); duraklatılmış iş ve backlog alınmaz', async () => {
    m = await mcpEnv()
    const sr = await m.project('SR')
    const tt = await m.project('TT')
    const mine = await todo(sr, 'benim')
    const theirs = await todo(tt, 'onların')
    const paused = await todo(sr, 'duraklı', 'urgent', {})
    expect((await m.ceoMatch('PATCH', `/issues/${paused.id}`, `W/"${paused.id}:${paused.rowVersion}"`, { paused: true })).statusCode).toBe(200)
    const backlog = await m.issue(sr.id, { title: 'backlog' })
    const a = await m.client((await m.agent('narrow', ALL_SCOPES, ['SR'])).token)
    expect((await call(a, 'list_available_work', {})).s.items.map((i: { key: string }) => i.key)).toEqual([mine.key])
    expect((await call(a, 'claim_issue', { issue: theirs.key })).s).toMatchObject({ code: 'not_found' })
    expect((await call(a, 'claim_issue', { issue: paused.key })).s).toMatchObject({ subcode: 'claim_unavailable' })
    expect((await call(a, 'claim_issue', { issue: backlog.key })).s).toMatchObject({ subcode: 'claim_unavailable' })
    // yazma kapsamı olmayan ajan alamaz
    const ro = await m.client((await m.agent('reader', ['read'])).token)
    expect((await call(ro, 'claim_issue', { issue: mine.key })).s).toMatchObject({ code: 'scope_missing' })
  })
})

describe('kira (lease)', () => {
  it('renew_claim kirayı uzatır; süre dolunca iş düşer, başka ajan alır, eski sahip lease_expired görür', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const issue = await todo(p, 'kiralık')
    const a = await m.client((await m.agent('dev-a', ALL_SCOPES)).token)
    const b = await m.client((await m.agent('dev-b', ALL_SCOPES)).token)
    const got = await call(a, 'claim_issue', { issue: issue.key, ttlSeconds: 120 })
    expect(got.s.ttlSeconds).toBe(120)

    m.env.clock.set('2026-11-18T10:01:00.000Z')
    const renewed = await call(a, 'renew_claim', { claimId: got.s.claimId })
    expect(renewed.isError, JSON.stringify(renewed.s)).toBe(false)
    expect(renewed.s.expiresAt).toBe('2026-11-18T10:03:00.000Z')
    // kira bitmeden iş hâlâ kilitli
    expect(await asSystem(() => m.env.services.agentWork.expireDue())).toBe(0)
    expect((await call(b, 'claim_issue', { issue: issue.key })).s.subcode).toBe('claim_conflict')

    m.env.clock.set('2026-11-18T10:05:00.000Z')
    expect(await asSystem(() => m.env.services.agentWork.expireDue())).toBe(1)
    expect(m.count('issue_claim', "release_reason = 'expired'")).toBe(1)
    const exp = m.env.auditRows("action='expireClaim'")
    expect(exp).toHaveLength(1)
    expect(exp[0]!.actor_kind).toBe('system')
    expect((await call(a, 'renew_claim', { claimId: got.s.claimId })).s).toMatchObject({ code: 'rule_violation', subcode: 'lease_expired' })
    expect((await call(b, 'claim_issue', { issue: issue.key })).isError).toBe(false)
  })

  it('iş çalışmasa da alım sırasında süresi dolmuş kilit tembel temizlenir', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const issue = await todo(p, 'x')
    const a = await m.client((await m.agent('dev-a', ALL_SCOPES)).token)
    const b = await m.client((await m.agent('dev-b', ALL_SCOPES)).token)
    await call(a, 'claim_issue', { issue: issue.key, ttlSeconds: 60 })
    m.env.clock.set('2026-11-18T10:30:00.000Z')
    expect((await call(b, 'list_available_work', {})).s.items).toHaveLength(1)
    expect((await call(b, 'claim_issue', { issue: issue.key })).isError).toBe(false)
  })

  it('release_claim bırakır (idempotent); başkasının kilidine dokunamaz', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const issue = await todo(p, 'x')
    const a = await m.client((await m.agent('dev-a', ALL_SCOPES)).token)
    const b = await m.client((await m.agent('dev-b', ALL_SCOPES)).token)
    const got = await call(a, 'claim_issue', { issue: issue.key })
    expect((await call(b, 'release_claim', { claimId: got.s.claimId })).s.code).toBe('not_found')
    expect((await call(b, 'renew_claim', { claimId: got.s.claimId })).s.code).toBe('not_found')
    expect((await call(a, 'release_claim', { claimId: got.s.claimId, note: 'bitti' })).s).toMatchObject({ released: true, alreadyReleased: false })
    expect((await call(a, 'release_claim', { claimId: got.s.claimId })).s).toMatchObject({ released: true, alreadyReleased: true })
    expect((await call(b, 'claim_issue', { issue: issue.key })).isError).toBe(false)
  })
})

describe('CEO yüzeyi: masa, zorla bırakma, denetim, olay', () => {
  it('masa durumları: aktif / bekliyor (soru) / takıldı (kalp atışı sustu) / duraklatıldı; token durumu; zorla bırakma', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const i1 = await todo(p, 'bir')
    const i2 = await todo(p, 'iki')
    await m.agent('idle', ALL_SCOPES)
    const a = await m.client((await m.agent('dev-a', ALL_SCOPES)).token)
    const b = await m.client((await m.agent('dev-b', ALL_SCOPES)).token)
    await m.agent('dev-p', ALL_SCOPES)
    await call(a, 'claim_issue', { issue: i1.key, ttlSeconds: 600 })
    const gb = await call(b, 'claim_issue', { issue: i2.key, ttlSeconds: 600 })
    expect((await m.ceo('POST', '/agents/dev-p:pause')).statusCode).toBe(200)

    const desk = async () => Object.fromEntries(((await m.ceo('GET', '/agent-work/desk')).json() as Array<{ agentId: string }>).map((x) => [x.agentId, x]))
    let d = await desk()
    expect(d['dev-a']).toMatchObject({ status: 'aktif', claims: [{ issueKey: i1.key }], waiting: [], token: { state: 'gecerli' } })
    expect(d['idle']).toMatchObject({ status: 'bekliyor', claims: [] })
    expect(d['dev-p']).toMatchObject({ status: 'duraklatildi' })
    expect(d['dev-a'].lastActivityAt).toBeTruthy()

    // dev-a CEO'ya soru sorar → bekliyor
    const q = await call(a, 'ask_question', { projectId: p.id, title: 'Hangisi?', options: [{ label: 'A' }, { label: 'B' }], idempotencyKey: 'ask-question-key-1' })
    expect(q.isError, JSON.stringify(q.s)).toBe(false)
    d = await desk()
    expect(d['dev-a']).toMatchObject({ status: 'bekliyor' })
    expect(d['dev-a'].waiting).toHaveLength(1)
    expect(d['dev-a'].waiting[0]).toMatchObject({ kind: 'question' })

    // 400 sn sessizlik (> ttl/2) → takıldı (kira 600 sn bitmedi)
    m.env.clock.set('2026-11-18T10:06:40.000Z')
    d = await desk()
    expect(d['dev-b']).toMatchObject({ status: 'takildi' })

    const claims = (await m.ceo('GET', '/agent-work/claims')).json() as Array<{ id: string; agentId: string }>
    expect(claims.map((c) => c.agentId).sort()).toEqual(['dev-a', 'dev-b'])
    expect((await m.ceo('POST', `/agent-work/claims/${gb.s.claimId}:release`, { body: { reason: '' } })).statusCode).toBe(422)
    const rel = await m.ceo('POST', `/agent-work/claims/${gb.s.claimId}:release`, { body: { reason: 'takıldı, başkası alsın' } })
    expect(rel.statusCode, rel.body).toBe(204)
    expect(m.count('issue_claim', "release_reason = 'forced'")).toBe(1)
    expect((await m.ceo('POST', `/agent-work/claims/${gb.s.claimId}:release`, { body: { reason: 'tekrar' } })).statusCode).toBe(409)
    expect((await call(b, 'renew_claim', { claimId: gb.s.claimId })).s).toMatchObject({ subcode: 'lease_expired' })

    const rows = m.env.auditRows("record_type='issue_claim' AND result='ok'")
    expect(rows.map((r) => [r.action, r.actor_id])).toEqual([
      ['claimIssue', 'dev-a'],
      ['claimIssue', 'dev-b'],
      ['forceReleaseClaim', 'ceo'],
    ])
  })

  it('SSE olay günlüğü: alma/bırakma record.changed {issue_claim} üretir; ajan REST ve müşteri görünümü reddedilir', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const issue = await todo(p, 'x')
    const ag = await m.agent('dev-a', ALL_SCOPES)
    const a = await m.client(ag.token)
    const got = await call(a, 'claim_issue', { issue: issue.key })
    await call(a, 'release_claim', { claimId: got.s.claimId })
    const ev = (m.env.db.prepare("SELECT payload_json FROM event_log WHERE type = 'record.changed'").all() as Array<{ payload_json: string }>).map((r) => JSON.parse(r.payload_json) as { type: string; id: string })
    expect(ev.filter((e) => e.type === 'issue_claim' && e.id === got.s.claimId)).toHaveLength(2)

    expect((await ag.req('GET', '/agent-work/desk')).statusCode).toBe(403)
    expect((await ag.req('PATCH', '/agent-work/settings', { body: { maxActiveClaims: 5 } })).statusCode).toBe(403)
    expect((await m.ceo('PUT', '/me/customer-view', { body: { on: true } })).statusCode).toBeLessThan(300)
    expect((await m.ceo('GET', '/agent-work/desk')).statusCode).toBe(404)
  })
})

describe('spec-0043: bağımlılık kilidi, sahiplenme ve liste', () => {
  const depend = async (a: { id: string }, b: { id: string }) => expect((await m.ceo('POST', `/issues/${a.id}/relations`, { body: { targetId: b.id, type: 'blocked_by' } })).statusCode).toBe(201)
  const keys = async (c: Parameters<typeof call>[0]) => (await call(c, 'list_available_work', {})).s.items.map((i: { key: string }) => i.key)
  const finish = (id: string) => m.env.db.prepare("UPDATE issue SET status = 'done' WHERE id = ?").run(id)
  const moveBack = (id: string) => m.env.db.prepare("UPDATE issue SET status = 'todo' WHERE id = ?").run(id)

  it('AC-2: liste kilitli todo işi vermez, kendi doing işini verir; sahiplenme reddedilir; bağımlılık bitince açılır', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const a = await m.client((await m.agent('dev-a', ALL_SCOPES)).token)
    const dep = await m.issue(p.id, { title: 'ön koşul' })
    const locked = await todo(p, 'kilitli')
    const mine = await m.issue(p.id, { title: 'benim', status: 'doing', assignee: 'dev-a' })
    await depend(locked, dep)
    await depend(mine, dep)
    expect(await keys(a)).toEqual([mine.key])
    const refused = await call(a, 'claim_issue', { issue: locked.key })
    expect(refused.s).toMatchObject({ code: 'rule_violation', subcode: 'dependency_open', status: 409 })
    expect(refused.s.title).toContain(dep.key)
    expect(m.count('issue_claim')).toBe(0)
    finish(dep.id)
    expect(await keys(a)).toEqual([locked.key, mine.key])
  })

  it('AC-2: öncelikte önde 500 kilitli iş varken kilitsiz iş döner', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const dep = await m.issue(p.id, { title: 'ön koşul' })
    const first = await todo(p, 'kilitli', 'urgent')
    await depend(first, dep)
    const free = await todo(p, 'serbest', 'low')
    const row = m.env.db.prepare('SELECT * FROM issue WHERE id = ?').get(first.id) as Record<string, unknown>
    const cols = Object.keys(row)
    const ins = m.env.db.prepare(`INSERT INTO issue (${cols.join(',')}) VALUES (${cols.map((c) => `@${c}`).join(',')})`)
    const rel = m.env.db.prepare("INSERT INTO issue_relation (id, from_id, to_id, type) VALUES (?, ?, ?, 'blocked_by')")
    for (let n = 0; n < 500; n++) {
      ins.run({ ...row, id: `kopya-${n}`, key: `SR-${1000 + n}`, sequence: 1000 + n })
      rel.run(`rl-${n}`, `kopya-${n}`, dep.id)
    }
    const a = await m.client((await m.agent('dev-a', ALL_SCOPES)).token)
    expect(await keys(a)).toEqual([free.key])
  })

  it('AC-4: başlamış işte kilit yok; başlamamışa dönünce canlı kirayla da sahiplenme reddedilir, yenileme ve bırakma serbest', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const a = await m.client((await m.agent('dev-a', ALL_SCOPES)).token)
    const dep = await m.issue(p.id, { title: 'ön koşul' })
    const issue = await m.issue(p.id, { title: 'süren', status: 'doing', assignee: 'dev-a' })
    const got = await call(a, 'claim_issue', { issue: issue.key })
    await depend(issue, dep)
    expect((await call(a, 'claim_issue', { issue: issue.key })).s).toMatchObject({ renewed: true })
    expect((await call(a, 'release_claim', { claimId: got.s.claimId })).isError).toBe(false)
    const again = await call(a, 'claim_issue', { issue: issue.key })
    expect(again.isError).toBe(false)
    moveBack(issue.id)
    const before = m.env.db.prepare('SELECT expires_at FROM issue_claim WHERE id = ?').get(again.s.claimId)
    m.env.clock.set('2026-11-18T10:01:00.000Z')
    expect((await call(a, 'claim_issue', { issue: issue.key })).s).toMatchObject({ subcode: 'dependency_open' })
    expect(m.env.db.prepare('SELECT expires_at FROM issue_claim WHERE id = ?').get(again.s.claimId)).toEqual(before)
    expect((await call(a, 'renew_claim', { claimId: again.s.claimId })).isError).toBe(false)
    expect((await call(a, 'release_claim', { claimId: again.s.claimId })).isError).toBe(false)
  })
})

import { afterEach, describe, expect, it } from 'vitest'
import { asSystem } from '../helpers.js'
import { body, etagOf, idemKey, problem, workEnv, type WorkEnv } from '../work/env.js'
import { countRows } from './seed.js'

// spec-0018 REQ-3,4,5,6 (T-3 ikinci yarı): sohbet, penpot, zamanlama, yakalama, sözlük, beklenen, plan, planlama.
// Yazma: CEO ve kapsamdaki ajan 409 project_archived (satır değişmez), kapsam dışı ajan 404. Okuma: yalnız CEO, kimlikle/tek adla.

let w: WorkEnv
afterEach(async () => w?.close())

const archive = async (code: string) => w.ceoMatch('PATCH', `/projects/${code}`, etagOf(await w.ceo('GET', `/projects/${code}`)), { status: 'archived' })
const idem = () => ({ 'idempotency-key': idemKey() })
const sub = (r: { statusCode: number; body: string }) => (r.statusCode === 409 ? (JSON.parse(r.body) as { code: string; subcode?: string }) : { code: String(r.statusCode), subcode: undefined })

async function setup() {
  w = await workEnv()
  const p = await w.project('TW')
  const other = await w.project('SR')
  const inScope = await w.agent('dev', ['read', 'write:comments', 'write:docs', 'write:issues'], ['TW'])
  const outScope = await w.agent('other', ['read', 'write:comments', 'write:docs', 'write:issues'], ['SR'])
  return { p, other, inScope, outScope }
}

describe('sohbet', () => {
  it('arşivli proje kanalı listede yok; CEO kimlikle okur; ajan 404; gönderme 409 (CEO ve kapsamdaki ajan), kapsam dışı 404, mesaj eklenmez', async () => {
    const { p, inScope, outScope } = await setup()
    const list = body<{ items: Array<{ id: string; kind: string; projectId: string | null }> }>(await w.ceo('GET', '/chat/channels')).items
    const ch = list.find((c) => c.kind === 'project' && c.projectId === p.id)!
    expect(ch).toBeDefined()
    expect((await w.ceo('POST', `/chat/channels/${ch.id}/messages`, { body: { text: 'merhaba' }, headers: idem() })).statusCode).toBe(201)
    await archive('TW')
    expect(body<{ items: Array<{ id: string }> }>(await w.ceo('GET', '/chat/channels')).items.some((c) => c.id === ch.id)).toBe(false)
    expect(body<{ items: Array<{ id: string }> }>(await inScope.req('GET', '/chat/channels')).items.some((c) => c.id === ch.id)).toBe(false)
    const msgs = countRows(w, 'chat_message')
    // okuma: yalnız CEO, kimlikle
    expect((await w.ceo('GET', `/chat/channels/${ch.id}/messages`)).statusCode).toBe(200)
    expect((await inScope.req('GET', `/chat/channels/${ch.id}/messages`)).statusCode).toBe(404)
    // yazma
    const c = await w.ceo('POST', `/chat/channels/${ch.id}/messages`, { body: { text: 'x' }, headers: idem() })
    expect(sub(c)).toMatchObject({ code: 'rule_violation', subcode: 'project_archived' })
    const a = await inScope.req('POST', `/chat/channels/${ch.id}/messages`, { body: { text: 'x' }, headers: idem() })
    expect(sub(a)).toMatchObject({ code: 'rule_violation', subcode: 'project_archived' })
    expect((await outScope.req('POST', `/chat/channels/${ch.id}/messages`, { body: { text: 'x' }, headers: idem() })).statusCode).toBe(404)
    expect(countRows(w, 'chat_message')).toBe(msgs)
  })

  it('kayıt sohbeti açma arşivli kayıtta 409, kanal eklenmez; arşivden çıkınca kanal listede geri gelir', async () => {
    const { p } = await setup()
    const issue = await w.issue(p.id)
    await archive('TW')
    const before = countRows(w, 'chat_channel')
    const r = await w.ceo('POST', '/chat/record-channels', { body: { recordType: 'issue', recordId: issue.id }, headers: idem() })
    expect(sub(r)).toMatchObject({ code: 'rule_violation', subcode: 'project_archived' })
    expect(countRows(w, 'chat_channel')).toBe(before)
    await w.ceoMatch('PATCH', '/projects/TW', etagOf(await w.ceo('GET', '/projects/TW?includeArchived=true')), { status: 'active' })
    expect(body<{ items: Array<{ projectId: string | null; kind: string }> }>(await w.ceo('GET', '/chat/channels')).items.some((c) => c.kind === 'project' && c.projectId === p.id)).toBe(true)
  })
})

describe('sözlük, beklenen, yakalama, zamanlama, plan, planlama', () => {
  it('her yazma yolu arşivli projede 409 project_archived ve satır değişmez; kapsam dışı ajan 404', async () => {
    const { p, inScope, outScope } = await setup()
    const term = body<{ id: string }>(await w.ceo('POST', '/glossary', { body: { projectId: p.id, term: 'Birim', definition: 'tanım' }, headers: idem() }))
    const expRes = await w.ceo('POST', '/expectations', { body: { projectId: p.id, title: 'Bekle', description: 'd' }, headers: idem() })
    const exp = body<{ id: string; key: string }>(expRes)
    const expEtag = etagOf(expRes)
    const item = body<{ id: string }>(await w.ceo('POST', `/projects/${p.key}/plans/items`, { body: { title: 'Kalem', detail: '', links: [] }, headers: idem() }))
    const riskRes = await w.ceo('POST', '/risks', { body: { projectId: p.id, title: 'Risk', probability: 2, impact: 2 }, headers: idem() })
    const risk = body<{ id: string; key: string }>(riskRes)
    const riskEtag = etagOf(riskRes)
    const sched = await w.ceo('POST', '/schedules', { body: { agentId: 'dev', projectId: p.id, title: 'Haftalık', cron: '0 9 * * 1', kind: 'issue' }, headers: idem() })
    expect(sched.statusCode, sched.body).toBe(201)
    const scheduleId = body<{ id: string }>(sched).id
    const etagSched = etagOf(sched)
    await archive('TW')
    const tables = ['glossary_term', 'expectation', 'plan_item', 'risk', 'agent_schedule', 'capture', 'issue', 'document']
    const snap = () => tables.map((t) => countRows(w, t))
    const state = () => JSON.stringify(w.env.db.prepare('SELECT term, definition FROM glossary_term WHERE id = ?').get(term.id)) + JSON.stringify(w.env.db.prepare('SELECT status, version FROM expectation WHERE id = ?').get(exp.id)) + JSON.stringify(w.env.db.prepare('SELECT title FROM plan_item WHERE id = ?').get(item.id)) + JSON.stringify(w.env.db.prepare('SELECT status, version FROM risk WHERE id = ?').get(risk.id)) + JSON.stringify(w.env.db.prepare('SELECT cron, enabled, version FROM agent_schedule WHERE id = ?').get(scheduleId))
    const s0 = snap()
    const st0 = state()
    const calls: Array<[string, () => Promise<{ statusCode: number; body: string }>]> = [
      ['glossary add', () => w.ceo('POST', '/glossary', { body: { projectId: p.id, term: 'Yeni', definition: 'd' }, headers: idem() })],
      ['glossary patch', () => w.ceo('PATCH', `/glossary/${term.id}`, { body: { definition: 'x' } })],
      ['glossary delete', () => w.ceo('DELETE', `/glossary/${term.id}`)],
      ['expectation create', () => w.ceo('POST', '/expectations', { body: { projectId: p.id, title: 'Y', description: 'd' }, headers: idem() })],
      ['expectation complete', () => w.ceoMatch('POST', `/expectations/${exp.id}:complete`, expEtag, {})],
      ['expectation visibility', () => w.ceoMatch('PATCH', `/expectations/${exp.id}/visibility`, expEtag, { visibility: 'customer' })],
      ['capture', () => w.ceo('POST', '/captures', { body: { projectId: p.id, kind: 'expectation', text: 'not' }, headers: idem() })],
      ['capture by code', () => w.ceo('POST', '/captures', { body: { projectId: 'TW', kind: 'issue', text: 'not' }, headers: idem() })],
      ['plans ensure', () => w.ceo('POST', `/projects/${p.key}/plans:ensure`, { headers: idem() })],
      ['plan item create', () => w.ceo('POST', `/projects/${p.key}/plans/items`, { body: { title: 'Y', detail: '', links: [] }, headers: idem() })],
      ['plan item patch', () => w.ceo('PATCH', `/plans/items/${item.id}`, { body: { title: 'Z' }, headers: idem() })],
      ['plan item delete', () => w.ceo('DELETE', `/plans/items/${item.id}`, { headers: idem() })],
      ['risk create', () => w.ceo('POST', '/risks', { body: { projectId: p.id, title: 'R2', probability: 1, impact: 1 }, headers: idem() })],
      ['risk patch', () => w.ceoMatch('PATCH', `/risks/${risk.id}`, riskEtag, { title: 'R3' })],
      ['schedule create', () => w.ceo('POST', '/schedules', { body: { agentId: 'dev', projectId: p.id, title: 'Y', cron: '0 9 * * 2', kind: 'issue' }, headers: idem() })],
      ['schedule patch', () => w.ceoMatch('PATCH', `/schedules/${scheduleId}`, etagSched, { enabled: false })],
      ['schedule delete', () => w.ceoMatch('DELETE', `/schedules/${scheduleId}`, etagSched)],
      ['agent glossary', () => inScope.req('POST', '/glossary', { body: { projectId: p.id, term: 'A', definition: 'd' }, headers: idem() })],
    ]
    for (const [name, call] of calls) {
      const r = await call()
      expect(r.statusCode, `${name}: ${r.body}`).toBe(409)
      expect(sub(r), name).toMatchObject({ code: 'rule_violation', subcode: 'project_archived' })
    }
    const o1 = await outScope.req('POST', '/glossary', { body: { projectId: p.id, term: 'A', definition: 'd' }, headers: idem() })
    expect(o1.statusCode).toBe(404)
    // Ajan sözlük kaydını silemez (politika, kapsamdan önce): 403; satır değişmez (aşağıda `snap`/`state`).
    expect((await outScope.req('DELETE', `/glossary/${term.id}`)).statusCode).toBe(403)
    expect(snap()).toEqual(s0)
    expect(state()).toBe(st0)
    void problem
  })

  it('okuma: tek adlandırılan arşivli proje ve kimlikle tek kayıt yalnız CEO; ajan 404/boş; çok projeli süzgeçte gizli', async () => {
    const { p, inScope } = await setup()
    const term = body<{ id: string }>(await w.ceo('POST', '/glossary', { body: { projectId: p.id, term: 'Birim', definition: 'tanım' }, headers: idem() }))
    const exp = body<{ id: string }>(await w.ceo('POST', '/expectations', { body: { projectId: p.id, title: 'Bekle', description: 'd' }, headers: idem() }))
    const risk = body<{ id: string }>(await w.ceo('POST', '/risks', { body: { projectId: p.id, title: 'Risk', probability: 2, impact: 2 }, headers: idem() }))
    await w.ceo('POST', `/projects/${p.key}/plans:ensure`, { headers: idem() })
    await archive('TW')
    const ids = (r: { statusCode: number; body: string }) => {
      expect(r.statusCode, r.body).toBe(200)
      return (JSON.parse(r.body) as { items: Array<{ id: string }> }).items.map((i) => i.id)
    }
    // liste: projesiz ve çok projeli gizli, tek adlandırılan CEO'ya açık
    expect(ids(await w.ceo('GET', '/glossary'))).not.toContain(term.id)
    expect(ids(await w.ceo('GET', '/glossary?project=TW'))).toContain(term.id)
    expect((await inScope.req('GET', '/glossary?project=TW')).statusCode).toBe(404)
    expect(ids(await w.ceo('GET', '/expectations'))).not.toContain(exp.id)
    expect(ids(await w.ceo('GET', '/expectations?project=TW'))).toContain(exp.id)
    expect(ids(await w.ceo('GET', '/expectations?project=TW,SR'))).not.toContain(exp.id)
    expect(ids(await w.ceo('GET', '/risks?project=TW'))).toContain(risk.id)
    expect(ids(await w.ceo('GET', '/risks'))).not.toContain(risk.id)
    expect(ids(await inScope.req('GET', '/risks?project=TW'))).toEqual([])
    // kimlikle tek kayıt
    expect((await w.ceo('GET', `/expectations/${exp.id}`)).statusCode).toBe(200)
    expect((await inScope.req('GET', `/expectations/${exp.id}`)).statusCode).toBe(404)
    expect((await w.ceo('GET', `/risks/${risk.id}`)).statusCode).toBe(200)
    expect((await inScope.req('GET', `/risks/${risk.id}`)).statusCode).toBe(404)
    // plan okuma
    expect((await w.ceo('GET', `/projects/${p.key}/plans`)).statusCode).toBe(200)
    expect((await inScope.req('GET', `/projects/${p.key}/plans`)).statusCode).toBe(404)
  })

  it('zamanlama listesi arşivli projenin programını gizler; CEO kimlikle (PATCH dışında okuma yok) ve arşivden çıkınca geri gelir', async () => {
    const { p } = await setup()
    const s = body<{ id: string }>(await w.ceo('POST', '/schedules', { body: { agentId: 'dev', projectId: p.id, title: 'H', cron: '0 9 * * 1', kind: 'issue' }, headers: idem() }))
    await archive('TW')
    expect(body<{ items: Array<{ id: string }> }>(await w.ceo('GET', '/schedules')).items.map((i) => i.id)).not.toContain(s.id)
    await w.ceoMatch('PATCH', '/projects/TW', etagOf(await w.ceo('GET', '/projects/TW')), { status: 'active' })
    expect(body<{ items: Array<{ id: string }> }>(await w.ceo('GET', '/schedules')).items.map((i) => i.id)).toContain(s.id)
  })
})

describe('arka plan: zamanlanmış çalıştırma', () => {
  it('arşivli projenin programı skipped:project_archived olur, kayıt üretmez; arşivden çıkınca çalışır', async () => {
    const { p } = await setup()
    const s = body<{ id: string }>(await w.ceo('POST', '/schedules', { body: { agentId: 'dev', projectId: p.id, title: 'H', cron: '* * * * *', kind: 'issue' }, headers: idem() }))
    await archive('TW')
    w.env.db.prepare("UPDATE agent_schedule SET next_run_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(s.id)
    const issues = countRows(w, 'issue')
    const expectations = countRows(w, 'expectation')
    const r = await asSystem(() => w.env.services.schedules.tick())
    expect(r).toEqual({ fired: 0, skipped: 1 })
    expect(w.env.db.prepare('SELECT last_result FROM agent_schedule WHERE id = ?').get(s.id)).toEqual({ last_result: 'skipped:project_archived' })
    expect(countRows(w, 'issue')).toBe(issues)
    expect(countRows(w, 'expectation')).toBe(expectations)
  })
})

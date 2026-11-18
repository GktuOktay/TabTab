import { afterEach, describe, expect, it } from 'vitest'
import { etagOf } from '../work/env.js'
import { ALL_SCOPES, call, idem, mcpEnv, type McpEnv } from './env.js'

// KA-13: MCP ile açılan soru CEO'nun Sorular kutusuna düşer; withdraw_question yalnız kendi açık sorusunu geri çeker.
let m: McpEnv
afterEach(async () => m?.close())

describe('KA-13: ask_question → CEO kutusu', () => {
  it('soru açık listede, sayaç +1, soru bildirimi, denetim createQuestion via=mcp', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const a = await m.agent('asker', ['read', 'write:questions'])
    const c = await m.client(a.token)
    const before = (await m.ceo('GET', '/counters')).json() as { questions: number }
    const r = await call(c, 'ask_question', { projectId: p.id, title: 'Hangi veritabanı?', body: 'Bağlam metni', options: [{ label: 'SQLite', pros: 'basit' }, { label: 'PG', cons: 'işletme' }], recommendation: 'SQLite', source: 'spec §4', idempotencyKey: idem() })
    expect(r.isError, JSON.stringify(r.s)).toBe(false)
    expect(r.s).toMatchObject({ status: 'open', key: 'SR-S1' })
    expect(r.text).not.toContain('Hangi')

    const open = (await m.ceo('GET', '/questions?f.status=open')).json() as { items: Array<{ id: string; key: string; askedBy: string; options: unknown[]; title: string }> }
    expect(open.items.map((q) => q.id)).toContain(r.s.id)
    expect(open.items.find((q) => q.id === r.s.id)).toMatchObject({ askedBy: 'asker', title: 'Hangi veritabanı?' })
    expect(open.items.find((q) => q.id === r.s.id)!.options).toHaveLength(2)
    expect(((await m.ceo('GET', '/counters')).json() as { questions: number }).questions).toBe(before.questions + 1)
    const notes = (await m.ceo('GET', '/notifications')).json() as { items: Array<{ kind: string; recordId: string | null }> }
    expect(notes.items.some((n) => n.kind === 'soru' && n.recordId === r.s.id)).toBe(true)

    const row = m.env.auditRows("action='createQuestion'").at(-1)!
    expect(row).toMatchObject({ actor_kind: 'agent', actor_id: 'asker', via: 'mcp', result: 'ok', token_id: a.tokenId })
    expect(row.id).toBe(r.meta.auditId)
  })

  it('aynı idempotencyKey ikinci soru açmaz (ilk sonuç döner); aynı anahtar + farklı girdi hata; anahtarsız şema hatası', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const a = await m.agent('asker', ALL_SCOPES)
    const c = await m.client(a.token)
    const key = idem()
    const one = await call(c, 'ask_question', { projectId: p.id, title: 'Bir', idempotencyKey: key })
    const two = await call(c, 'ask_question', { projectId: p.id, title: 'Bir', idempotencyKey: key })
    expect(two.s).toEqual(one.s)
    expect(two.meta.replayed).toBe(true)
    expect(m.count('question')).toBe(1)
    const other = await call(c, 'ask_question', { projectId: p.id, title: 'Başka', idempotencyKey: key })
    expect(other.isError).toBe(true)
    expect(other.s.code).toBe('idempotency_mismatch')
    expect((await call(c, 'ask_question', { projectId: p.id, title: 'x' })).isError).toBe(true)
  })

  it('kapsam: write:questions yoksa scope_missing, token projesi dışı proje not_found; get_question CEO cevabını untrusted ile döner', async () => {
    m = await mcpEnv()
    const sr = await m.project('SR')
    const tt = await m.project('TT')
    const ro = await m.agent('reader', ['read'])
    const rc = await m.client(ro.token)
    expect((await call(rc, 'ask_question', { projectId: sr.id, title: 'x', idempotencyKey: idem() })).s.code).toBe('scope_missing')
    const a = await m.agent('asker', ['read', 'write:questions'], ['SR'])
    const c = await m.client(a.token)
    expect((await call(c, 'ask_question', { projectId: tt.id, title: 'x', idempotencyKey: idem() })).s.code).toBe('not_found')
    const q = await call(c, 'ask_question', { projectId: sr.id, title: 'T', body: 'GÖVDE', options: [{ label: 'A', pros: 'artı' }], idempotencyKey: idem() })
    const got = await call(c, 'get_question', { idOrKey: q.s.key, project: 'SR' })
    expect(got.s.question).toMatchObject({ key: q.s.key, status: 'open' })
    expect(got.s.untrusted).toMatchObject({ body: 'GÖVDE' })
    expect(JSON.stringify({ ...got.s, untrusted: undefined })).not.toContain('GÖVDE')
    expect(got.s.version).toBe(1)
  })

  it('withdraw_question: kendi açık sorusunu geri çeker; cevaplanmış soruyu çekemez; yanlış sürüm 412', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const a = await m.agent('asker', ALL_SCOPES)
    const c = await m.client(a.token)
    const q1 = await call(c, 'ask_question', { projectId: p.id, title: 'Bir', idempotencyKey: idem() })
    const stale = await call(c, 'withdraw_question', { id: q1.s.id, ifRowVersion: 9, reason: 'vazgeçtim' })
    expect(stale.s).toMatchObject({ code: 'precondition_failed', status: 412 })
    const ok = await call(c, 'withdraw_question', { id: q1.s.id, ifRowVersion: q1.s.version, reason: 'vazgeçtim' })
    expect(ok.isError, JSON.stringify(ok.s)).toBe(false)
    expect(ok.s.status).toBe('withdrawn')
    expect(m.env.auditRows("action='withdrawQuestion'").at(-1)).toMatchObject({ actor_id: 'asker', via: 'mcp', result: 'ok' })
    expect((await m.ceo('GET', '/questions?f.status=open')).json()).toMatchObject({ total: 0 })

    const q2 = await call(c, 'ask_question', { projectId: p.id, title: 'İki', options: [{ label: 'A' }], idempotencyKey: idem() })
    const detail = await m.ceo('GET', `/questions/${q2.s.id}`)
    const opt = (detail.json() as { options: Array<{ id: string }> }).options[0]!
    const ans = await m.ceoMatch('POST', `/questions/${q2.s.id}/answer`, etagOf(detail), { optionId: opt.id })
    expect(ans.statusCode, ans.body).toBe(200)
    const late = await call(c, 'withdraw_question', { id: q2.s.id, ifRowVersion: (ans.json() as { rowVersion: number }).rowVersion, reason: 'geç' })
    expect(late.isError).toBe(true)

    // başkasının sorusu geri çekilemez
    const other = await m.agent('other', ALL_SCOPES)
    const q3 = await call(c, 'ask_question', { projectId: p.id, title: 'Üç', idempotencyKey: idem() })
    const r = await call(await m.client(other.token), 'withdraw_question', { id: q3.s.id, ifRowVersion: q3.s.version, reason: 'x' })
    expect(r.isError).toBe(true)
  })
})

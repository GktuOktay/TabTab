import { asSystem } from '../helpers.js'
import { afterEach, describe, expect, it } from 'vitest'
import { body, etagOf, workEnv, type WorkEnv } from '../work/env.js'

// KA-42: zamanlanmış ajan işleri.
let w: WorkEnv
afterEach(async () => w?.close())

const create = (over: Record<string, unknown>) => w.ceo('POST', '/schedules', { body: { title: 'Haftalık rapor', cron: '*/5 * * * *', kind: 'expectation', ...over } })
const rows = () => w.env.db.prepare('SELECT * FROM agent_schedule').all() as Array<{ id: string; next_run_at: string; last_run_at: string | null; last_result: string | null; enabled: number }>

describe('KA-42: zamanlanmış ajan işleri', () => {
  it('CEO oluşturur; sonraki çalışma cron\'dan hesaplanır; geçersiz cron/ajan/proje 422; ajan oluşturamaz', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    const a = await w.agent('worker', ['read', 'write:comments', 'write:issues'])
    const ok = await create({ agentId: 'worker', projectId: p.id })
    expect(ok.statusCode, ok.body).toBe(201)
    expect(body(ok)).toMatchObject({ agentId: 'worker', cron: '*/5 * * * *', enabled: true, nextRunAt: '2026-11-18T10:05:00.000Z', rowVersion: 1 })
    expect(w.env.auditRows("action='createSchedule'")).toHaveLength(1)
    for (const bad of [{ cron: 'nonsense nonsense' }, { cron: '60 * * * *' }, { agentId: 'ghost' }, { projectId: '01ARZ3NDEKTSV4RRFFQ69G5FAV' }]) {
      const r = await create({ agentId: 'worker', projectId: p.id, ...bad })
      expect(r.statusCode, JSON.stringify(bad)).toBe(422)
    }
    const denied = await a.req('POST', '/schedules', { body: { agentId: 'worker', projectId: p.id, title: 'x', cron: '* * * * *', kind: 'issue' } })
    expect(body<{ code: string }>(denied).code).toBe('agent_not_allowed')
    expect(rows()).toHaveLength(1)
    // ajan kendi programını okur
    const mine = body<{ items: unknown[] }>(await a.req('GET', '/schedules'))
    expect(mine.items).toHaveLength(1)
  })

  it('vakti gelen program beklenen açar (kaynak, denetim, bildirim); vakit gelmeden çalışmaz', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    await w.agent('worker', ['read'])
    await create({ agentId: 'worker', projectId: p.id, body: 'Haftalık özet hazırla' })
    const { services, clock } = w.env
    expect(await asSystem(() => services.schedules.tick())).toEqual({ fired: 0, skipped: 0 })
    clock.set('2026-11-18T10:05:30.000Z')
    expect(await asSystem(() => services.schedules.tick())).toEqual({ fired: 1, skipped: 0 })
    const ex = body<{ items: Array<{ key: string; title: string; description: string }> }>(await w.ceo('GET', '/expectations')).items
    expect(ex).toHaveLength(1)
    expect(ex[0]).toMatchObject({ key: 'SR-B1', title: 'Haftalık rapor', description: 'Haftalık özet hazırla' })
    const s = rows()[0]!
    expect(s).toMatchObject({ last_result: 'expectation:SR-B1', next_run_at: '2026-11-18T10:10:00.000Z', last_run_at: '2026-11-18T10:05:30.000Z' })
    const audit = w.env.auditRows("action='runSchedule'")
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ actor_kind: 'system', actor_id: 'system:schedule', result: 'ok' })
    expect(w.env.auditRows("action='createExpectation'").at(-1)).toMatchObject({ actor_kind: 'system' })
    expect(await asSystem(() => services.schedules.tick())).toEqual({ fired: 0, skipped: 0 }) // aynı dakika ikinci kez çalışmaz
  })

  it('kaçırılan çalışmalar tek çalıştırmayla kapanır; issue türü ajana atanmış todo iş açar', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    await w.agent('worker', ['read'])
    await create({ agentId: 'worker', projectId: p.id, kind: 'issue', title: 'Bağımlılıkları denetle', cron: '0 * * * *' })
    w.env.clock.set('2026-11-18T15:30:00.000Z') // 10:00'dan sonra 5 saat atlandı
    expect(await asSystem(() => w.env.services.schedules.tick())).toEqual({ fired: 1, skipped: 0 })
    const issues = body<{ items: Array<{ key: string; status: string; assignees: string[]; title: string }> }>(await w.ceo('GET', '/issues')).items
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({ title: 'Bağımlılıkları denetle', assignees: ['worker'], status: 'todo' })
    expect(rows()[0]!.next_run_at).toBe('2026-11-18T16:00:00.000Z')
    expect((await asSystem(() => w.env.services.schedules.tick())).fired).toBe(0)
  })

  it('duraklatılmış ajan için atlanır (skipped, kayıt yok); program yine ilerler', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    await w.agent('worker', ['read'])
    await create({ agentId: 'worker', projectId: p.id })
    w.env.db.prepare("UPDATE agent SET paused_at = '2026-11-18T09:00:00.000Z' WHERE id = 'worker'").run()
    w.env.clock.set('2026-11-18T10:06:00.000Z')
    expect(await asSystem(() => w.env.services.schedules.tick())).toEqual({ fired: 0, skipped: 1 })
    expect(rows()[0]).toMatchObject({ last_result: 'skipped:agent_paused', next_run_at: '2026-11-18T10:10:00.000Z' })
    expect(w.env.db.prepare('SELECT COUNT(*) c FROM expectation').get()).toEqual({ c: 0 })
  })

  it('PATCH: devre dışı bırakınca çalışmaz, yeniden açınca yeniden hesaplanır; If-Match; DELETE', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    await w.agent('worker', ['read'])
    const made = await create({ agentId: 'worker', projectId: p.id })
    const id = body<{ id: string }>(made).id
    expect((await w.ceo('PATCH', `/schedules/${id}`, { body: { enabled: false } })).statusCode).toBe(428)
    const off = await w.ceoMatch('PATCH', `/schedules/${id}`, etagOf(made), { enabled: false })
    expect(off.statusCode, off.body).toBe(200)
    expect(body(off)).toMatchObject({ enabled: false, nextRunAt: null, rowVersion: 2 })
    w.env.clock.set('2026-11-18T12:00:00.000Z')
    expect(await asSystem(() => w.env.services.schedules.tick())).toEqual({ fired: 0, skipped: 0 })
    const stale = await w.ceoMatch('PATCH', `/schedules/${id}`, etagOf(made), { enabled: true })
    expect(stale.statusCode).toBe(412)
    const on = await w.ceoMatch('PATCH', `/schedules/${id}`, etagOf(off), { enabled: true, cron: '30 14 * * *' })
    expect(body(on)).toMatchObject({ enabled: true, cron: '30 14 * * *', nextRunAt: '2026-11-18T14:30:00.000Z' })
    expect((await w.ceoMatch('PATCH', `/schedules/${id}`, etagOf(on), { cron: 'bad' })).statusCode).toBe(422)
    const del = await w.ceoMatch('DELETE', `/schedules/${id}`, etagOf(on))
    expect(del.statusCode).toBe(204)
    expect(rows()).toHaveLength(0)
    expect(w.env.auditRows("action IN ('updateSchedule','deleteSchedule') AND result = 'ok'")).toHaveLength(3)
  })

  it('müşteri görünümünde program uçları 404 (okuma) ya da 403 (yazma)', async () => {
    w = await workEnv()
    const p = await w.project('SR')
    await w.agent('worker', ['read'])
    await w.ceo('PUT', '/me/customer-view', { body: { on: true } })
    expect((await w.ceo('GET', '/schedules')).statusCode).toBe(404)
    expect(body<{ code: string }>(await create({ agentId: 'worker', projectId: p.id })).code).toBe('customer_view_readonly')
  })
})

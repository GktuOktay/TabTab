import type { Principal } from '@tabtab/domain'
import { afterEach, describe, expect, it } from 'vitest'
import { claimQueuedAt, runInContext } from '../../src/db/async.js'
import { verifyChain } from '../../src/audit/verify.js'
import { TOOLS } from '../../src/mcp/tools/index.js'
import { SYSTEM_TEST } from '../db/testdb.js'
import { ALL_SCOPES, call, idem, mcpEnv, type Called, type McpEnv } from './env.js'

// spec-0044 AC-4..8, AC-10: kuyruktan gelen satırlar (`queuedAt`).
let m: McpEnv
afterEach(async () => m?.close())

const NOW = '2026-11-18T10:00:00.000Z'
const MIN = 60_000
const DAY = 86_400_000
const at = (offsetMs: number): string => new Date(Date.parse(NOW) + offsetMs).toISOString()
const QUEUE_TOOLS = ['ask_question', 'create_issue', 'create_delivery', 'create_report', 'create_risk', 'comment', 'save_work_summary']
const TEXT = {
  queue_key_missing: 'Permanent refusal. queuedAt was sent without an idempotency key. Do not resend this line as it is.',
  queue_time_invalid: 'Permanent refusal. queuedAt is more than 5 minutes ahead of server time. Do not resend this line as it is.',
  queue_line_expired: 'Permanent refusal. queuedAt is more than 14 days old and no stored response exists for this key. Do not resend this line as it is.',
}

async function setup(scopes: string[] = ALL_SCOPES, agentId = 'queue-a') {
  m = await mcpEnv()
  const a = await m.agent(agentId, scopes)
  const projectId = (await m.project('SR')).id
  const issueId = (await m.issue(projectId)).id
  m.env.clock.set(NOW)
  return { a, projectId, issueId, c: await m.client(a.token) }
}
type Setup = Awaited<ReturnType<typeof setup>>

/** Yedi aracın geçerli girdisi (anahtar hariç) ve açtığı kaydın tablosu ile zaman sütunu. */
const lines = (s: Setup): Array<[string, Record<string, unknown>, string, string]> => [
  ['ask_question', { projectId: s.projectId, title: 'Which one?' }, 'question', 'created_at'],
  ['create_issue', { projectId: s.projectId, title: 'queued issue' }, 'issue', 'created_at'],
  ['create_delivery', { projectId: s.projectId, title: 'queued delivery' }, 'delivery', 'created_at'],
  ['create_report', { projectId: s.projectId, title: 'queued report', body: 'text' }, 'report', 'created_at'],
  ['create_risk', { projectId: s.projectId, title: 'queued risk', probability: 2, impact: 2 }, 'risk', 'created_at'],
  ['comment', { recordType: 'issue', id: s.issueId, text: 'queued comment' }, 'comment', 'at'],
  ['save_work_summary', { item: s.issueId, summary: 'queued summary' }, 'runner_session', 'summary_at'],
]

const okRows = () => m.env.auditRows("actor_kind = 'agent' AND result = 'ok'")
const writes = (): number => (m.env.db.prepare('SELECT COALESCE(SUM(writes), 0) AS n FROM agent_usage_day').get() as { n: number }).n
/** Günün istek sayacı bellektedir (`requests.test.ts` ile aynı okuma). */
const requests = (agentId: string): number => {
  const { tallies } = m.env.services.quota as unknown as { tallies: Map<string, { days: Map<string, { used: number }> }> }
  return [...(tallies.get(agentId)?.days.values() ?? [])].at(-1)?.used ?? 0
}
const keys = (): number => m.count('idempotency_key')
const claimOf = (row: { payload_json: string | null }): unknown => (row.payload_json === null ? undefined : (JSON.parse(row.payload_json) as { queuedAtClaimed?: unknown }).queuedAtClaimed)
const refused = (r: Called, sub: keyof typeof TEXT): void => {
  expect([r.isError, r.s.code, r.s.status, r.s.subcode, r.s.detail]).toEqual([true, 'validation_failed', 422, sub, TEXT[sub]])
  expect(r.text).toBe(`validation_failed/${sub}: ${TEXT[sub]}`)
}

describe('AC-4: saklı yanıt queuedAt’ten etkilenmez', () => {
  it('queuedAt’siz ilk çağrı, sonra iki farklı queuedAt ile tekrar: aynı yanıt, yeni kayıt ve denetim satırı yok', async () => {
    const s = await setup()
    const args = { projectId: s.projectId, title: 'once', idempotencyKey: idem() }
    const first = await call(s.c, 'create_issue', args)
    expect(first.isError).toBe(false)
    const [issues, rows] = [m.count('issue'), m.env.auditRows().length]
    for (const queuedAt of [at(-DAY), at(-2 * DAY)]) {
      const r = await call(s.c, 'create_issue', { ...args, queuedAt })
      expect([r.isError, r.s, r.meta.replayed]).toEqual([false, first.s, true])
    }
    expect([m.count('issue'), m.env.auditRows().length]).toEqual([issues, rows])
  })
})

describe('AC-5: anahtarsız queuedAt', () => {
  it.each([
    ['comment', 'comment'],
    ['save_work_summary', 'runner_session'],
  ])('%s → queue_key_missing, kayıt yok', async (tool, table) => {
    const s = await setup()
    const args = lines(s).find((l) => l[0] === tool)![1]
    refused(await call(s.c, tool, { ...args, queuedAt: at(0) }), 'queue_key_missing')
    expect(m.count(table)).toBe(0)
  })
})

describe('AC-6: zaman sınırı', () => {
  it('+5 dakika ve tam 14 gün kabul', async () => {
    const s = await setup()
    for (const queuedAt of [at(5 * MIN), at(-14 * DAY)]) {
      expect((await call(s.c, 'create_issue', { projectId: s.projectId, title: 'edge', idempotencyKey: idem(), queuedAt })).isError).toBe(false)
    }
  })

  it.each([
    ['queue_time_invalid' as const, 5 * MIN + 1000],
    ['queue_line_expired' as const, -14 * DAY - 1000],
  ])('1 saniye ötesi → %s; değer metinde yok; kayıt ve anahtar kalmaz', async (sub, offset) => {
    const s = await setup()
    const before = [m.count('issue'), keys()]
    const args = { projectId: s.projectId, title: 'late', idempotencyKey: idem() }
    const r = await call(s.c, 'create_issue', { ...args, queuedAt: at(offset) })
    refused(r, sub)
    expect(JSON.stringify([r.s, r.text])).not.toContain(at(offset).slice(0, 10))
    expect([m.count('issue'), keys()]).toEqual(before)
    // Anahtar saklanmadı: aynı anahtar geçerli zamanla yazar.
    expect((await call(s.c, 'create_issue', { ...args, queuedAt: at(0) })).meta.replayed).toBeUndefined()
    expect(m.count('issue')).toBe((before[0] as number) + 1)
  })

  it.each([['2026-11-18T10:00:00+03:00'], ['2026-11-18 10:00:00Z'], ['2026-11-18'], ['yesterday'], ['2026-11-18T10:00:00.0000000000000Z']])('UTC ISO 8601 olmayan %s → -32602', async (queuedAt) => {
    const s = await setup()
    const r = await call(s.c, 'create_issue', { projectId: s.projectId, title: 'bad', idempotencyKey: idem(), queuedAt })
    expect(r.isError).toBe(true)
    expect(r.text).toContain('-32602')
    expect(keys()).toBe(0)
  })

  it('anahtarı saklı istek, queuedAt 14 günü geçmiş olsa da saklı sonucu alır', async () => {
    const s = await setup()
    const args = { projectId: s.projectId, title: 'kept', idempotencyKey: idem(), queuedAt: at(-13 * DAY) }
    const first = await call(s.c, 'create_issue', args)
    m.env.clock.set(at(3 * DAY))
    const again = await call(s.c, 'create_issue', args)
    expect([again.isError, again.s, again.meta.replayed]).toEqual([false, first.s, true])
  })
})

describe('AC-7: denetim işareti', () => {
  it('yedi araç: kayıt ve denetim zamanı sunucu saati, ok satırlarında beyan, zincir geçer', async () => {
    const s = await setup()
    const claimed = at(-DAY)
    for (const [tool, args, table, column] of lines(s)) {
      const before = okRows().length
      const r = await call(s.c, tool, { ...args, idempotencyKey: idem(), queuedAt: claimed })
      expect([tool, r.isError, r.text]).toEqual([tool, false, r.text])
      const added = okRows().slice(before)
      expect([tool, added.length > 0]).toEqual([tool, true])
      for (const row of added) expect([tool, row.at, claimOf(row)]).toEqual([tool, NOW, claimed])
      const times = m.env.db.prepare(`SELECT ${column} AS t FROM ${table} ORDER BY rowid DESC LIMIT 1`).get() as { t: string }
      expect([tool, times.t]).toEqual([tool, NOW])
    }
    expect(verifyChain(m.env.db).ok).toBe(true)
  })

  it('denied satırında beyan yok; queuedAt’siz çağrının yükü bugünkü gibi', async () => {
    const s = await setup(['read', 'write:comments'])
    expect((await call(s.c, 'create_issue', { projectId: s.projectId, title: 'x', idempotencyKey: idem(), queuedAt: at(0) })).s.code).toBe('scope_missing')
    const denied = m.env.auditRows("result = 'denied'")
    expect(denied.length).toBe(1)
    expect(denied.map(claimOf)).toEqual([undefined])
    const args = { recordType: 'issue', id: s.issueId, text: 'same' }
    const before = okRows().length
    expect((await call(s.c, 'comment', { ...args, idempotencyKey: idem() })).isError).toBe(false)
    expect((await call(s.c, 'comment', { ...args, idempotencyKey: idem(), queuedAt: at(0) })).isError).toBe(false)
    const [plain, queued] = okRows().slice(before)
    expect(claimOf(plain!)).toBeUndefined()
    const { queuedAtClaimed, ...rest } = JSON.parse(queued!.payload_json) as Record<string, unknown>
    expect(queuedAtClaimed).toBe(at(0))
    expect(Object.keys(rest).length === 0 ? null : JSON.stringify(rest)).toBe(plain!.payload_json)
  })

  it('beyanı kabul edilmiş çağrı sonradan reddedilirse denied satırı beyan taşımaz', async () => {
    const s = await setup()
    const summary = { item: s.issueId, summary: 'x' }
    expect((await call(s.c, 'save_work_summary', summary)).isError).toBe(false)
    expect((await call(s.c, 'save_work_summary', { ...summary, idempotencyKey: idem(), queuedAt: at(-DAY) })).s.subcode).toBe('queue_line_stale')
    m.env.db.prepare("UPDATE project SET archived_at = ?, status = 'archived' WHERE id = ?").run(NOW, s.projectId)
    expect((await call(s.c, 'create_issue', { projectId: s.projectId, title: 'x', idempotencyKey: idem(), queuedAt: at(0) })).s.subcode).toBe('project_archived')
    const denied = m.env.auditRows("result = 'denied'")
    expect(denied.map((r) => (JSON.parse(r.payload_json) as { code?: string }).code)).toEqual(['queue_line_stale', 'project_archived'])
    expect(denied.map(claimOf)).toEqual([undefined, undefined])
  })

  it('aynı gövdedeki queuedAt’siz ikinci çağrının satırında beyan yok', async () => {
    const s = await setup()
    const before = okRows().length
    const msg = (id: number, extra: Record<string, unknown>) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'comment', arguments: { recordType: 'issue', id: s.issueId, text: `batch ${id}`, idempotencyKey: idem(), ...extra } } })
    const res = await m.raw({ authorization: `Bearer ${s.a.token}` }, [msg(1, { queuedAt: at(0) }), msg(2, {})])
    expect(res.status).toBe(200)
    await res.text()
    expect(okRows().slice(before).map(claimOf).sort()).toEqual([at(0), undefined])
  })

  it('beyanı yalnız çağıran ajanın ok satırı taşır; çağıranın verdiği alan atılır; ertelenen iş taşımaz', async () => {
    const s = await setup()
    const { audit, adb } = m.env
    const agent = (agentId: string): Principal => ({ kind: 'agent', agentId, tokenId: s.a.tokenId, scopes: [], projects: ['*'] })
    const entry = (principal: Principal, recordId: string) => ({ principal, action: 'addComment', recordType: 'issue', recordId, summary: 'x', payload: { keep: 1, queuedAtClaimed: 'forged' } })
    let done = (): void => undefined
    const later = new Promise<void>((r) => (done = r))
    await runInContext(SYSTEM_TEST, async () => {
      claimQueuedAt(NOW, s.a.id)
      await adb.tx(async () => {
        await audit.appendAsync(entry(agent(s.a.id), 'mine'))
        await audit.appendAsync(entry(agent('other'), 'other'))
        await audit.appendAsync(entry({ kind: 'system', job: 'audit' }, 'system'))
        adb.afterCommit(() => {
          runInContext(SYSTEM_TEST, () => adb.tx(() => audit.appendAsync(entry(agent(s.a.id), 'deferred')))).then(done, done)
        })
      })
    })
    await later
    await runInContext(SYSTEM_TEST, () => adb.tx(() => audit.appendAsync(entry(agent(s.a.id), 'no-claim'))))
    const payload = (id: string): unknown => JSON.parse(m.env.auditRows('record_id = ?', id)[0]!.payload_json)
    expect(payload('mine')).toEqual({ keep: 1, queuedAtClaimed: NOW })
    for (const id of ['other', 'system', 'deferred', 'no-claim']) expect([id, payload(id)]).toEqual([id, { keep: 1 }])
  })

  it('başka hiçbir araç queuedAt kabul etmez', () => {
    const withField = TOOLS.filter((t) => 'queuedAt' in t.input.shape).map((t) => t.name)
    expect(withField.sort()).toEqual([...QUEUE_TOOLS].sort())
  })
})

describe('AC-8: agency-gate', () => {
  it('queuedAt’li create_issue izinli alan kuralına takılmaz', async () => {
    const s = await setup(['read', 'write:issues'], 'agency-gate')
    const r = await call(s.c, 'create_issue', { projectId: s.projectId, title: 'gate issue', idempotencyKey: idem(), queuedAt: at(0) })
    expect([r.isError, r.s.code]).toEqual([false, undefined])
  })
})

describe('AC-10: kota', () => {
  it('ilk satır sunucu gününe 1 yazma; tekrar 1 istek 0 yazma; retler yazma saymaz', async () => {
    const s = await setup()
    const args = { projectId: s.projectId, title: 'count', idempotencyKey: idem(), queuedAt: at(-10 * DAY) }
    const zero = writes()
    expect((await call(s.c, 'create_issue', args)).isError).toBe(false)
    expect(writes()).toBe(zero + 1)
    expect((m.env.db.prepare('SELECT day FROM agent_usage_day WHERE writes > 0').all() as Array<{ day: string }>).map((r) => r.day)).toEqual([NOW.slice(0, 10)])
    const before = requests(s.a.id)
    expect((await call(s.c, 'create_issue', args)).meta.replayed).toBe(true)
    expect([requests(s.a.id) - before, writes()]).toEqual([1, zero + 1])
    refused(await call(s.c, 'comment', { recordType: 'issue', id: s.issueId, text: 'x', queuedAt: at(0) }), 'queue_key_missing')
    refused(await call(s.c, 'create_issue', { ...args, idempotencyKey: idem(), queuedAt: at(DAY) }), 'queue_time_invalid')
    refused(await call(s.c, 'create_issue', { ...args, idempotencyKey: idem(), queuedAt: at(-15 * DAY) }), 'queue_line_expired')
    expect(writes()).toBe(zero + 1)
  })

  it('yazma kotası doluyken süresi geçmiş satır 429 değil queue_line_expired alır', async () => {
    const s = await setup()
    m.env.db.prepare('UPDATE agent SET daily_write_limit = 1 WHERE id = ?').run(s.a.id)
    const args = { projectId: s.projectId, title: 'full' }
    expect((await call(s.c, 'create_issue', { ...args, idempotencyKey: idem() })).isError).toBe(false)
    expect((await call(s.c, 'create_issue', { ...args, idempotencyKey: idem() })).s.subcode).toBe('daily_write_quota')
    refused(await call(s.c, 'create_issue', { ...args, idempotencyKey: idem(), queuedAt: at(-15 * DAY) }), 'queue_line_expired')
  })
})

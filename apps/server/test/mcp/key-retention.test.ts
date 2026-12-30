import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanupJob } from '../../src/jobs/handlers.js'
import { body, problem } from '../work/env.js'
import { ALL_SCOPES, call, mcpEnv, type McpEnv } from './env.js'

// spec-0044 AC-1..3: ajan tekrar anahtarı 15 gün yaşar. Temizlik işi sahte saatle gerçek veritabanı üzerinde koşar.
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

let m: McpEnv
let projectId: string
let start: number
beforeEach(async () => {
  m = await mcpEnv()
  projectId = (await m.project('SR')).id
  start = m.env.clock.now().getTime()
})
afterEach(async () => m?.close())

/** Saati ilk istekten `ms` sonrasına alır ve temizlik işini koşar. */
const cleanupAt = (ms: number) => {
  const nowIso = new Date(start + ms).toISOString()
  m.env.clock.set(nowIso)
  cleanupJob(m.env.path, { nowIso })
}
const issues = () => m.count('issue')

/** Aynı ajanın iki token'ı; süreleri sınırı aşsın diye baştan uzun verilir. */
async function writer() {
  const first = await m.agent('writer-a', ALL_SCOPES, ['*'], 30)
  const grant = { scopes: ALL_SCOPES, projects: ['*'], ttlDays: 30 }
  const signed = await m.env.signed(m.session, m.auth, { subjectType: 'token', subjectId: first.id, bind: grant })
  const r = await m.env.req('POST', `/agents/${first.id}/tokens`, { session: m.session, body: { ...grant, ...signed } })
  expect(r.statusCode, r.body).toBe(201)
  return { first: first.token, second: body<{ token: string }>(r).token }
}

type Reply = { ok: boolean; code: unknown; id: unknown; detail?: unknown }
type Send = (token: string, over?: Record<string, unknown>) => Promise<Reply>
const KEY = 'retention-key-12345678'
const channels: Array<[string, Send]> = [
  [
    'MCP',
    async (token, over = {}) => {
      const r = await call(await m.client(token), 'create_issue', { projectId, title: 'x', idempotencyKey: KEY, ...over })
      return { ok: !r.isError, code: r.s.code, id: r.s.id }
    },
  ],
  [
    'REST',
    async (token, over = {}) => {
      const r = await m.env.req('POST', '/issues', { headers: { authorization: `Bearer ${token}`, 'idempotency-key': KEY }, body: { projectId, title: 'x', ...over } })
      return { ok: r.statusCode === 201, code: problem(r).code, id: body(r).id, detail: problem(r).detail }
    },
  ],
]

describe.each(channels)('ajan tekrar anahtarı ömrü: %s', (_name, send) => {
  it('14 gün 23 saat sonra, temizlikten sonra, aynı istek ilk yanıtı verir; yeni token ile de (AC-2)', async () => {
    const { first, second } = await writer()
    const before = issues()
    const made = await send(first)
    expect(made.ok, JSON.stringify(made)).toBe(true)

    cleanupAt(14 * DAY + 23 * HOUR)
    expect(await send(first)).toEqual(made)
    expect(await send(second)).toEqual(made)
    expect(issues()).toBe(before + 1)
  })

  it('3 gün sonra farklı gövde 422 alır; anahtar silindikten sonra aynı istek yeni kayıt açar (AC-3)', async () => {
    const { first } = await writer()
    const before = issues()
    const made = await send(first)

    cleanupAt(3 * DAY)
    expect(await send(first, { title: 'y' })).toMatchObject({ ok: false, code: 'idempotency_mismatch' })
    expect(issues()).toBe(before + 1)

    cleanupAt(15 * DAY + 1000)
    const again = await send(first)
    expect(again.ok, JSON.stringify(again)).toBe(true)
    expect(again.id).not.toBe(made.id)
    expect(issues()).toBe(before + 2)
  })
})

describe('büyük ajan yanıtı (AC-1)', () => {
  it('24 saatten sonra gövde silinir, anahtar kalır: aynı istek 409 alır ve kayıt açılmaz', async () => {
    const { first } = await writer()
    const send = channels[1]![1]
    const big = { body: 'u'.repeat(9000) }
    const before = issues()
    expect((await send(first, big)).ok).toBe(true)

    cleanupAt(DAY + 1000)
    expect(await send(first, big)).toMatchObject({ ok: false, code: 'idempotent_replay_secret' })
    const rest = await channels[1]![1](first, big)
    expect(rest.detail).toBe('This response cannot be replayed. The first request was processed; read the record before sending it again.')
    expect(issues()).toBe(before + 1)
    expect(m.count('idempotency_key', 'key = ?', KEY)).toBe(1)
  })
})

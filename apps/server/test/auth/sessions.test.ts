import { Readable } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import { IDLE_MS, ABSOLUTE_MS, SessionService } from '../../src/auth/sessions.js'
import { sha256Hex } from '../../src/auth/crypto.js'
import type { AsyncDb } from '../../src/db/async.js'
import { fakeClock } from '../helpers.js'
import { SYSTEM_TEST, holdLock, tempDb } from '../db/testdb.js'
import { workEnv } from '../work/env.js'

const START = '2026-11-18T10:00:00.000Z'
const later = (ms: number): string => new Date(Date.parse(START) + ms).toISOString()
let cleanup: (() => void) | undefined
afterEach(() => cleanup?.())

async function make() {
  const t = tempDb({ async: { test: { outsideContext: SYSTEM_TEST } } })
  cleanup = t.cleanup
  const clock = fakeClock(START)
  const domain = { nowIso: () => clock.now().toISOString() }
  const sessions = new SessionService(t.adb, domain, IDLE_MS)
  const { id } = await sessions.create()
  const idHash = sha256Hex(id)
  const lastSeen = (): string => (t.db.prepare('SELECT last_seen_at AS at FROM session WHERE id_hash = ?').get(idHash) as { at: string }).at
  return { ...t, clock, domain, sessions, id, idHash, lastSeen }
}

describe('oturum doğrulama', () => {
  it('iptal edilen oturum doğrulanmaz', async () => {
    const s = await make()
    expect(await s.sessions.authenticate(s.id)).not.toBeNull()
    await s.sessions.revoke(s.idHash)
    expect(await s.sessions.authenticate(s.id)).toBeNull()
  })

  it('mutlak süresi dolan oturum doğrulanmaz', async () => {
    const s = await make()
    s.db.prepare('UPDATE session SET last_seen_at = ?').run(later(ABSOLUTE_MS - 1))
    s.clock.set(later(ABSOLUTE_MS))
    expect(await s.sessions.authenticate(s.id)).toBeNull()
  })

  it('boşta süresi dolan oturum doğrulanmaz', async () => {
    const s = await make()
    s.clock.set(later(IDLE_MS))
    expect(await s.sessions.authenticate(s.id)).toBeNull()
  })

  it('akış durumu yalnız iptal edilmemiş ve süresi dolmamış oturumda geçerlidir', async () => {
    const s = await make()
    expect(await s.sessions.streamState(s.idHash)).toEqual({ valid: true, customerView: false })
    s.clock.set(later(ABSOLUTE_MS))
    expect((await s.sessions.streamState(s.idHash)).valid).toBe(false)
    s.clock.set(START)
    await s.sessions.revoke(s.idHash)
    expect((await s.sessions.streamState(s.idHash)).valid).toBe(false)
  })

  it('damga yalnız aralık dolunca yazılır', async () => {
    const s = await make()
    s.clock.set(later(59_000))
    await s.sessions.authenticate(s.id)
    expect(s.lastSeen()).toBe(START)
    s.clock.set(later(60_000))
    await s.sessions.authenticate(s.id)
    expect(s.lastSeen()).toBe(later(60_000))
  })

  it('okumadan sonra iptal edilen oturumun damgası yazılmaz', async () => {
    const s = await make()
    s.clock.set(later(60_000))
    const revoking: AsyncDb = Object.assign(Object.create(s.adb) as AsyncDb, {
      get: async (sql: string, params?: readonly unknown[]) => {
        const row = await s.adb.get(sql, params)
        await s.sessions.revoke(s.idHash)
        return row
      },
      run: s.adb.run.bind(s.adb),
      tx: s.adb.tx.bind(s.adb),
    })
    await new SessionService(revoking, s.domain, IDLE_MS).authenticate(s.id)
    expect(s.lastSeen()).toBe(START)
  })

  it('damga yazılamazsa istek düşmez', async () => {
    const s = await make()
    s.clock.set(later(60_000))
    const lock = holdLock(s.path)
    try {
      expect(await s.sessions.authenticate(s.id)).not.toBeNull()
    } finally {
      lock.release()
    }
    expect(s.lastSeen()).toBe(START)
  }, 15_000)
})

describe('gövde sürerken oturum kapanması', () => {
  it('istek gövde doğrulamasından önce 401 alır', async () => {
    const w = await workEnv()
    cleanup = undefined
    try {
      const body = new Readable({
        read() {
          w.env.db.prepare('UPDATE session SET revoked_at = ?').run(new Date().toISOString())
          this.push('{}')
          this.push(null)
        },
      })
      const r = await w.ceo('POST', '/questions', { body, headers: { 'content-type': 'application/json' } })
      expect(r.statusCode, r.body).toBe(401)
    } finally {
      await w.close()
    }
  })
})

import { Writable } from 'node:stream'
import type { Clock } from '../src/clock.js'
import { loadConfig, type Config } from '../src/config.js'
import { createLogger } from '../src/logger.js'
import { runInContext } from '../src/db/async.js'
import { SYSTEM_TEST } from './db/testdb.js'

/** Servis senkron da olsa async de olsa aynı biçimde beklenir; senkron fırlatma da reddedilen söz olur. */
export const later = async <R>(fn: () => R | Promise<R>): Promise<R> => await fn()

/** Gerçek uygulamayı kuran testte servisi doğrudan çağırmak için; istek bağlamı olmadan yazma `no_authority` alır. */
export const asSystem = <R>(fn: () => R | Promise<R>): Promise<R> => runInContext(SYSTEM_TEST, () => later(fn))

export function fakeClock(start = '2026-11-18T10:00:00.000Z'): Clock & { set(iso: string): void } {
  let t = new Date(start)
  return { now: () => new Date(t), set: (iso) => (t = new Date(iso)) }
}

export function testConfig(over: Record<string, string> = {}): Config {
  return loadConfig({ NODE_ENV: 'test', TABTAB_VERSION: '1.2.3', TABTAB_COMMIT: 'abc1234', ...over })
}

/** Log satırlarını belleğe toplayan pino hedefi. */
export function memoryLogger(level = 'info') {
  const lines: Array<Record<string, unknown>> = []
  const stream = new Writable({
    write(chunk: Buffer, _enc, cb) {
      for (const l of chunk.toString().split('\n').filter(Boolean)) lines.push(JSON.parse(l) as Record<string, unknown>)
      cb()
    },
  })
  return { logger: createLogger(level, stream), lines }
}

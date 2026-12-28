import { deny, type Principal } from '@tabtab/domain'
import { domainClock } from '../../src/clock.js'
import { ulidIdGen } from '../../src/ids.js'
import type { AsyncDb } from '../../src/db/async.js'
import type { Db } from '../../src/db/connection.js'
import { AuditService, rowToSealed, type SealedAudit } from '../../src/audit/service.js'
import { MemoryAnchorSpool } from '../../src/audit/anchor-spool.js'
import { asSystem, fakeClock } from '../helpers.js'
import { tempDb } from '../db/testdb.js'

export const CEO: Principal = { kind: 'ceo' }
export const AGENT: Principal = { kind: 'agent', agentId: 'spec-critic', tokenId: 'tk1', scopes: [], projects: ['p1'] }

/** `fn`'i tek yazma işleminde koşar (`appendAsync` işlem ister). */
export const inTx = <R>(adb: AsyncDb, fn: () => Promise<R>): Promise<R> => asSystem(() => adb.tx(fn))

export const readTail = (db: Db): { seq: number; hash: string } | null => (db.prepare('SELECT seq, hash FROM audit_event ORDER BY seq DESC LIMIT 1').get() as { seq: number; hash: string } | undefined) ?? null

export const readRange = (db: Db, fromSeqExclusive: number, limit: number): SealedAudit[] =>
  (db.prepare('SELECT * FROM audit_event WHERE seq > ? ORDER BY seq LIMIT ?').all(fromSeqExclusive, limit) as Array<Parameters<typeof rowToSealed>[0]>).map(rowToSealed)

export function auditEnv(opts: { spool?: boolean } = {}) {
  const t = tempDb()
  const clock = fakeClock()
  const ids = ulidIdGen(() => clock.now().getTime())
  const spool = opts.spool === false ? undefined : new MemoryAnchorSpool()
  const audit = new AuditService({ db: t.adb, clock: domainClock(clock), ids, ...(spool ? { spool } : {}) })
  /** Tek işlemde n adet `ok` satırı. */
  const write = (n: number, action = 'createIssue'): Promise<void> =>
    inTx(t.adb, async () => {
      for (let i = 0; i < n; i++) await audit.appendAsync({ principal: CEO, action, recordType: 'issue', recordId: `i${i}`, summary: `s${i}` })
    })
  return { ...t, clock, ids, audit, spool, write, deniedInput: (n = 0) => ({ principal: AGENT, action: 'updateIssue', recordType: 'issue', recordId: `x${n}`, summary: 'red', deny: deny('forbidden', 'yetki yok') }) }
}

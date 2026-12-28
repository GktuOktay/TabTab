import { deny, type Principal } from '@tabtab/domain'
import { domainClock } from '../../src/clock.js'
import { ulidIdGen } from '../../src/ids.js'
import { asyncOf } from '../../src/db/async.js'
import type { Db } from '../../src/db/connection.js'
import { AuditService } from '../../src/audit/service.js'
import { MemoryAnchorSpool } from '../../src/audit/anchor-spool.js'
import { asSystem, fakeClock } from '../helpers.js'
import { tempDb } from '../db/testdb.js'

export const CEO: Principal = { kind: 'ceo' }
export const AGENT: Principal = { kind: 'agent', agentId: 'spec-critic', tokenId: 'tk1', scopes: [], projects: ['p1'] }

/** `fn`'i tek yazma işleminde koşar (`appendAsync` işlem ister). */
export const inTx = <R>(db: Db, fn: () => Promise<R>): Promise<R> => asSystem(() => asyncOf(db).tx(fn))

export function auditEnv(opts: { spool?: boolean } = {}) {
  const t = tempDb()
  const clock = fakeClock()
  const ids = ulidIdGen(() => clock.now().getTime())
  const spool = opts.spool === false ? undefined : new MemoryAnchorSpool()
  const audit = new AuditService({ db: t.db, clock: domainClock(clock), ids, ...(spool ? { spool } : {}) })
  /** Tek işlemde n adet `ok` satırı. */
  const write = (n: number, action = 'createIssue'): Promise<void> =>
    inTx(t.db, async () => {
      for (let i = 0; i < n; i++) await audit.appendAsync({ principal: CEO, action, recordType: 'issue', recordId: `i${i}`, summary: `s${i}` })
    })
  return { ...t, clock, ids, audit, spool, write, deniedInput: (n = 0) => ({ principal: AGENT, action: 'updateIssue', recordType: 'issue', recordId: `x${n}`, summary: 'red', deny: deny('forbidden', 'yetki yok') }) }
}

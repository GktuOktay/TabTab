import type { Logger } from 'pino'
import type { AuditInput, Principal } from '@tabtab/domain'
import type { AuditService, SealedAudit } from '../audit/service.js'
import { triggerAbortCode } from '../audit/service.js'
import { asyncOf, DbLayerError, isOff, isThenable, openTransaction, type Authority, type TxOptions } from '../db/async.js'
import type { Db } from '../db/connection.js'
import type { EventService } from '../events/service.js'
import { AppError } from '../http/problem.js'
import { ruleViolation } from './errors.js'

// `src/mcp` veritabanı katmanını içe aktaramaz (§9.1); bağlam ve yetki adlarını buradan alır. Sorgu yüzeyi dışa verilmez.
export { asAsync, currentSignal, declareAuthority, runInContext, type Async, type Authority } from '../db/async.js'

const queuedDenials = new WeakSet<object>()

/** Yazma sırası gelince yeniden koşan yetki (spec-0031 R-4). Reddi işaretlenir: yazma beklerken düşen istek denetim satırı bırakır (Y13). */
export function recheckAuthority(caller: string, run: () => void | Promise<void>): Authority {
  return {
    kind: 'recheck',
    caller,
    run: async () => {
      try {
        await run()
      } catch (e) {
        if (e instanceof AppError) queuedDenials.add(e)
        throw e
      }
    },
  }
}

export const deniedInQueue = (e: AppError): boolean => queuedDenials.has(e)

// İşlem sarmalayıcı (spec-0001 §7.2, §20.5, T-15): kural okuma + yazma + denetim `ok` satırı tek `BEGIN IMMEDIATE`
// içindedir. Red ya da tetikleyici hatası ROLLBACK eder; `denied` satırı HTTP katmanında (hata işleyicisi) ayrı kısa
// işlemde yazılır. `X-Audit-Id` için son yazılan denetim satırı döner; no-op'ta null.

export interface WriteCtx {
  principal: Principal
  requestId: string | null
}

export type AuditEntry = Omit<AuditInput, 'principal' | 'result' | 'requestId'>

export interface Tx {
  readonly ctx: WriteCtx
  /** Başarılı eylem denetim satırı (aynı işlemde). */
  audit(entry: AuditEntry, opts?: { anchor?: boolean }): SealedAudit
  /** Savepoint içinde dener: hata olursa yalnız o kısım geri alınır (toplu işlemde kayıt başına sonuç). */
  attempt<R>(fn: () => R): { ok: true; value: R } | { ok: false; error: unknown }
}

export interface AsyncTx {
  readonly ctx: WriteCtx
  audit(entry: AuditEntry, opts?: { anchor?: boolean }): Promise<SealedAudit>
  attempt<R>(fn: () => Promise<R>): Promise<{ ok: true; value: R } | { ok: false; error: unknown }>
}

export interface Written<T> {
  value: T
  /** Son denetim satırının kimliği (`X-Audit-Id`); no-op'ta null. */
  auditId: string | null
}

interface Frame {
  last: SealedAudit | null
  touched: Map<string, { type: string; id: string }>
}

interface UowState {
  sp: number
  /** İç içe `write` derinliği (0 = dışta). Dıştaki çağrı BEGIN/COMMIT, içtekiler SAVEPOINT/RELEASE/ROLLBACK TO kullanır. */
  depth: number
  frame: Frame | null
}

export class Uow {
  /** Durum işlem başınadır: açık async işlem varsa onun, yoksa senkron yolun (spec-0031 Ek E). */
  private readonly states = new WeakMap<object, UowState>()

  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly logger: Logger,
    /** Gerçek zamanlı olaylar (spec-0002): başarılı denetimli yazma COMMIT sonrası `record.changed` + `counter` üretir. */
    private readonly events?: EventService,
  ) {}

  private state(): UowState {
    const key = openTransaction(this.db) ?? this
    let st = this.states.get(key)
    if (!st) this.states.set(key, (st = { sp: 0, depth: 0, frame: null }))
    return st
  }

  /** K5: Promise dönen geri çağrı COMMIT'ten sonra yazardı; işlem geri alınır. */
  private settled<T>(value: T): T {
    if (!isThenable(value) || isOff(this.db, 'K5')) return value
    value.then(undefined, () => undefined)
    throw new DbLayerError('async_callback')
  }

  /**
   * İç içe çağrı (spec Delta 2): SAVEPOINT açar; denetim satırı, olay ve COMMIT yalnız en dıştadır. İçteki hata yalnız iç kısmı
   * geri alır ve yeniden fırlatılır; dıştaki yakalamazsa tamamı geri alınır.
   */
  private writeNested<T>(ctx: WriteCtx, fn: (tx: Tx) => T): Written<T> {
    const st = this.state()
    const frame = st.frame!
    const name = `uow${++st.sp}`
    const lastBefore = frame.last
    const touchedBefore = new Map(frame.touched)
    const tx = this.makeTx(ctx, frame)
    this.db.exec(`SAVEPOINT ${name}`)
    st.depth++
    try {
      const value = this.settled(fn(tx))
      this.db.exec(`RELEASE ${name}`)
      return { value, auditId: frame.last ? frame.last.id : null }
    } catch (e) {
      this.db.exec(`ROLLBACK TO ${name}`)
      this.db.exec(`RELEASE ${name}`)
      frame.last = lastBefore
      frame.touched.clear()
      for (const [k, v] of touchedBefore) frame.touched.set(k, v)
      throw this.translate(e)
    } finally {
      st.depth--
    }
  }

  private makeTx(ctx: WriteCtx, frame: Frame): Tx {
    return {
      ctx,
      audit: (entry, opts) => {
        frame.touched.set(`${entry.recordType}:${entry.recordId}`, { type: entry.recordType, id: entry.recordId })
        return (frame.last = this.audit.append({ ...entry, principal: ctx.principal, requestId: ctx.requestId }, opts))
      },
      attempt: (f) => {
        const name = `sp${++this.state().sp}`
        this.db.exec(`SAVEPOINT ${name}`)
        try {
          const value = this.settled(f())
          this.db.exec(`RELEASE ${name}`)
          return { ok: true, value }
        } catch (e) {
          this.db.exec(`ROLLBACK TO ${name}`)
          this.db.exec(`RELEASE ${name}`)
          return { ok: false, error: this.translate(e) }
        }
      },
    }
  }

  /** `guard`: Promise dönen geri çağrıyı türde de yasaklar (K5). */
  write<T>(ctx: WriteCtx, fn: (tx: Tx) => T, ...guard: T extends PromiseLike<unknown> ? [never] : []): Written<T>
  write<T>(ctx: WriteCtx, fn: (tx: Tx) => T): Written<T> {
    const st = this.state()
    if (st.depth > 0) return this.writeNested(ctx, fn)
    const frame: Frame = { last: null, touched: new Map() }
    const touched = frame.touched
    const tx: Tx = this.makeTx(ctx, frame)
    // K4: açık async işlem varsa ona savepoint olarak katılır; olaylarını en dış COMMIT yayar.
    const outer = openTransaction(this.db) ? `uow${++st.sp}` : null
    this.db.exec(outer ? `SAVEPOINT ${outer}` : 'BEGIN IMMEDIATE')
    st.frame = frame
    st.depth = 1
    try {
      const value = this.settled(fn(tx))
      if (this.events && touched.size > 0) {
        // Olay satırları aynı işlemde yazılır (geri alınırsa kaybolur); dağıtım COMMIT sonrası. Sohbet mesajı kendi `message` olayını üretir.
        for (const t of touched.values()) if (t.type !== 'message') this.events.record({ type: 'record.changed', payload: { type: t.type, id: t.id } })
        this.events.record({ type: 'counter', visibility: 'customer' })
      }
      this.db.exec(outer ? `RELEASE ${outer}` : 'COMMIT')
      if (!outer) this.events?.flush()
      return { value, auditId: frame.last ? frame.last.id : null }
    } catch (e) {
      if (outer) {
        this.db.exec(`ROLLBACK TO ${outer}`)
        this.db.exec(`RELEASE ${outer}`)
      } else {
        if (this.db.inTransaction) this.db.exec('ROLLBACK')
        this.events?.discard()
      }
      throw this.translate(e)
    } finally {
      st.frame = null
      st.depth = 0
    }
  }

  private makeAsyncTx(ctx: WriteCtx, frame: Frame, aux: boolean): AsyncTx {
    return {
      ctx,
      audit: async (entry, opts) => {
        frame.touched.set(`${entry.recordType}:${entry.recordId}`, { type: entry.recordType, id: entry.recordId })
        return (frame.last = await this.audit.appendAsync({ ...entry, principal: ctx.principal, requestId: ctx.requestId }, opts))
      },
      attempt: async (f) => {
        try {
          return { ok: true, value: await asyncOf(this.db).tx(f, { aux }) }
        } catch (e) {
          return { ok: false, error: this.translate(e) }
        }
      },
    }
  }

  /**
   * `write`'ın async ikizi. İç içe çağrı (async ya da senkron) aynı çerçeveyi paylaşır: denetim kimliği ve olaylar yalnız
   * en dıştadır; olaylar COMMIT'ten sonra yayılır, geri almada düşer.
   */
  async writeAsync<T>(ctx: WriteCtx, fn: (tx: AsyncTx) => Promise<T>, opts: TxOptions = {}): Promise<Written<T>> {
    const db = asyncOf(this.db)
    const aux = opts.aux === true
    try {
      return await db.tx(async () => {
        const st = this.state()
        if (st.depth > 0) {
          const frame = st.frame!
          const lastBefore = frame.last
          const touchedBefore = new Map(frame.touched)
          try {
            const value = await fn(this.makeAsyncTx(ctx, frame, aux))
            return { value, auditId: frame.last ? frame.last.id : null }
          } catch (e) {
            frame.last = lastBefore
            frame.touched.clear()
            for (const [k, v] of touchedBefore) frame.touched.set(k, v)
            throw e
          }
        }
        const frame: Frame = { last: null, touched: new Map() }
        st.frame = frame
        st.depth = 1
        try {
          const value = await fn(this.makeAsyncTx(ctx, frame, aux))
          if (this.events && frame.touched.size > 0) {
            for (const t of frame.touched.values()) if (t.type !== 'message') await this.events.recordAsync({ type: 'record.changed', payload: { type: t.type, id: t.id } })
            await this.events.recordAsync({ type: 'counter', visibility: 'customer' })
          }
          return { value, auditId: frame.last ? frame.last.id : null }
        } finally {
          st.frame = null
          st.depth = 0
        }
      }, opts)
    } catch (e) {
      throw this.translate(e)
    }
  }

  /**
   * Tetikleyici redleri servis hatasına çevrilir (§6.3); tetikleyiciye ulaşan her red kod yolunda atlanan bir kural
   * olduğu anlamına gelir ve ayrıca `warn` log'u üretir.
   */
  translate(e: unknown): unknown {
    if (e instanceof AppError) return e
    const code = triggerAbortCode(e)
    if (code === null) return e
    this.logger.warn({ trigger: code }, 'trigger rejected a write (rule bypassed in code path)')
    if (code === 'spec_unsigned') return ruleViolation('spec_unsigned', 'İş imzasız spec\'e bağlı; başlangıç durumuna geçemez.')
    if (code === 'version_conflict') return new AppError(409, 'version_conflict', 'Version conflict', 'The spec version or body hash is no longer current.')
    return new AppError(500, 'internal_error', 'Internal error', 'The server could not process the request.')
  }
}

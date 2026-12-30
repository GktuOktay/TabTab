import type { Logger } from 'pino'
import { QUEUE_REFUSALS, type QueueRefusalCode } from '@tabtab/api-contract'
import type { AuditInput, Principal } from '@tabtab/domain'
import type { AuditService, SealedAudit } from '../audit/service.js'
import { triggerAbortCode } from '../audit/service.js'
import { DbLayerError, isThenable, type AsyncDb, type Authority, type TxOptions } from '../db/async.js'
import type { EventService } from '../events/service.js'
import { AppError } from '../http/problem.js'
import { ruleViolation } from './errors.js'

// `src/mcp` veritabanı katmanını içe aktaramaz (§9.1); bağlam ve yetki adlarını buradan alır. Sorgu yüzeyi dışa verilmez.
export { claimQueuedAt, currentSignal, declareAuthority, queuedClaim, runInContext, type Authority } from '../db/async.js'

/** spec-0044: kuyruk satırının kalıcı reddi; metin sabittir, gönderilen değeri taşımaz. */
export const queueRefusal = (subcode: QueueRefusalCode): AppError => new AppError(422, 'validation_failed', 'Validation failed', QUEUE_REFUSALS[subcode], { subcode })

const queuedDenials = new WeakSet<object>()

/** Yazma sırası gelince yeniden koşan yetki (spec-0031 R-4). Reddi işaretlenir: yazma beklerken düşen istek denetim satırı bırakır (Y13). */
export function recheckAuthority(caller: string, run: () => void | Promise<void>, charge?: () => Promise<void>): Authority {
  return {
    kind: 'recheck',
    caller,
    // `run`'ın dışında: yardımcı işlemdeki yeniden doğrulama sayım yapmaz, kota reddi denetim satırı bırakmaz.
    ...(charge ? { charge } : {}),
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
  /** İç içe `writeAsync` derinliği (0 = dışta); içteki çağrı dıştakinin çerçevesini paylaşır. */
  depth: number
  frame: Frame | null
}

export class Uow {
  /** Durum işlem başınadır (spec-0031 Ek E). */
  private readonly states = new WeakMap<object, UowState>()

  constructor(
    private readonly db: AsyncDb,
    private readonly audit: AuditService,
    private readonly logger: Logger,
    /** Gerçek zamanlı olaylar (spec-0002): başarılı denetimli yazma COMMIT sonrası `record.changed` + `counter` üretir. */
    private readonly events?: EventService,
  ) {}

  private state(): UowState {
    const key = this.db.bridgedTx() ?? this
    let st = this.states.get(key)
    if (!st) this.states.set(key, (st = { depth: 0, frame: null }))
    return st
  }

  /** K5: geri çağrı Promise dönmelidir; dönmezse işlem geri alınır, hiçbir şey yazılmaz. */
  private async promised<T>(run: () => Promise<T>): Promise<T> {
    // eslint-disable-next-line tabtab/promise-handled -- dönenin Promise olup olmadığı beklenmeden önce sınanır; hemen ardından beklenir
    const value = run()
    if (!isThenable(value) && !this.db.isOff('K5')) throw new DbLayerError('sync_callback')
    return await value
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
          return { ok: true, value: await this.db.tx(f, { aux }) }
        } catch (e) {
          return { ok: false, error: this.translate(e) }
        }
      },
    }
  }

  /**
   * İç içe çağrı aynı çerçeveyi paylaşır: denetim kimliği ve olaylar yalnız
   * en dıştadır; olaylar COMMIT'ten sonra yayılır, geri almada düşer.
   */
  async writeAsync<T>(ctx: WriteCtx, fn: (tx: AsyncTx) => Promise<T>, opts: TxOptions = {}): Promise<Written<T>> {
    const db = this.db
    const aux = opts.aux === true
    try {
      return await db.tx(async () => {
        const st = this.state()
        if (st.depth > 0) {
          const frame = st.frame!
          const lastBefore = frame.last
          const touchedBefore = new Map(frame.touched)
          try {
            const value = await this.promised(() => fn(this.makeAsyncTx(ctx, frame, aux)))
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
          const value = await this.promised(() => fn(this.makeAsyncTx(ctx, frame, aux)))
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

import type { Logger } from 'pino'
import type { AuditInput, Principal } from '@tabtab/domain'
import type { AuditService, SealedAudit } from '../audit/service.js'
import { triggerAbortCode } from '../audit/service.js'
import type { Db } from '../db/connection.js'
import type { EventService } from '../events/service.js'
import { AppError } from '../http/problem.js'
import { ruleViolation } from './errors.js'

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

export interface Written<T> {
  value: T
  /** Son denetim satırının kimliği (`X-Audit-Id`); no-op'ta null. */
  auditId: string | null
}

interface Frame {
  last: SealedAudit | null
  touched: Map<string, { type: string; id: string }>
}

export class Uow {
  private sp = 0
  /** İç içe `write` derinliği (0 = dışta). Dıştaki çağrı BEGIN/COMMIT, içtekiler SAVEPOINT/RELEASE/ROLLBACK TO kullanır. */
  private depth = 0
  private frame: Frame | null = null

  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly logger: Logger,
    /** Gerçek zamanlı olaylar (spec-0002): başarılı denetimli yazma COMMIT sonrası `record.changed` + `counter` üretir. */
    private readonly events?: EventService,
  ) {}

  /**
   * İç içe çağrı (spec Delta 2): SAVEPOINT açar; denetim satırı, olay ve COMMIT yalnız en dıştadır. İçteki hata yalnız iç kısmı
   * geri alır ve yeniden fırlatılır; dıştaki yakalamazsa tamamı geri alınır.
   */
  private writeNested<T>(ctx: WriteCtx, fn: (tx: Tx) => T): Written<T> {
    const frame = this.frame!
    const name = `uow${++this.sp}`
    const lastBefore = frame.last
    const touchedBefore = new Map(frame.touched)
    const tx = this.makeTx(ctx, frame)
    this.db.exec(`SAVEPOINT ${name}`)
    this.depth++
    try {
      const value = fn(tx)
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
      this.depth--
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
        const name = `sp${++this.sp}`
        this.db.exec(`SAVEPOINT ${name}`)
        try {
          const value = f()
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

  write<T>(ctx: WriteCtx, fn: (tx: Tx) => T): Written<T> {
    if (this.depth > 0) return this.writeNested(ctx, fn)
    const frame: Frame = { last: null, touched: new Map() }
    const touched = frame.touched
    const tx: Tx = this.makeTx(ctx, frame)
    this.db.exec('BEGIN IMMEDIATE')
    this.frame = frame
    this.depth = 1
    try {
      const value = fn(tx)
      if (this.events && touched.size > 0) {
        // Olay satırları aynı işlemde yazılır (geri alınırsa kaybolur); dağıtım COMMIT sonrası. Sohbet mesajı kendi `message` olayını üretir.
        for (const t of touched.values()) if (t.type !== 'message') this.events.record({ type: 'record.changed', payload: { type: t.type, id: t.id } })
        this.events.record({ type: 'counter', visibility: 'customer' })
      }
      this.db.exec('COMMIT')
      this.events?.flush()
      return { value, auditId: frame.last ? frame.last.id : null }
    } catch (e) {
      if (this.db.inTransaction) this.db.exec('ROLLBACK')
      this.events?.discard()
      throw this.translate(e)
    } finally {
      this.frame = null
      this.depth = 0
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

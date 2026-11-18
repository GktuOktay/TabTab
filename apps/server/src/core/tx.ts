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

export class Uow {
  private sp = 0

  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly logger: Logger,
    /** Gerçek zamanlı olaylar (spec-0002): başarılı denetimli yazma COMMIT sonrası `record.changed` + `counter` üretir. */
    private readonly events?: EventService,
  ) {}

  write<T>(ctx: WriteCtx, fn: (tx: Tx) => T): Written<T> {
    let last: SealedAudit | null = null
    const touched = new Map<string, { type: string; id: string }>()
    const tx: Tx = {
      ctx,
      audit: (entry, opts) => {
        touched.set(`${entry.recordType}:${entry.recordId}`, { type: entry.recordType, id: entry.recordId })
        return (last = this.audit.append({ ...entry, principal: ctx.principal, requestId: ctx.requestId }, opts))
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
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const value = fn(tx)
      if (this.events && touched.size > 0) {
        // Olay satırları aynı işlemde yazılır (geri alınırsa kaybolur); dağıtım COMMIT sonrası. Sohbet mesajı kendi `message` olayını üretir.
        for (const t of touched.values()) if (t.type !== 'message') this.events.record({ type: 'record.changed', payload: { type: t.type, id: t.id } })
        this.events.record({ type: 'counter', visibility: 'customer' })
      }
      this.db.exec('COMMIT')
      this.events?.flush()
      return { value, auditId: last ? (last as SealedAudit).id : null }
    } catch (e) {
      if (this.db.inTransaction) this.db.exec('ROLLBACK')
      this.events?.discard()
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

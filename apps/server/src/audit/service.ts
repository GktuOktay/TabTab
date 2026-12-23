import type { Logger } from 'pino'
import { buildAuditRecord, burstDecision, denialPayload, actorFields, sealAuditRecord, GENESIS_HASH, type AuditInput, type AuditRecord, type Clock as DomainClock, type Deny, type IdGen } from '@tabtab/domain'
import type { Db } from '../db/connection.js'
import type { AnchorKind, AnchorSpool } from './anchor-spool.js'

// Denetim servisi (spec-0001 §6.1, §10, §20.5, §20.8; T-8). Tek yazıcı bağlantı; hash zinciri uygulamada hesaplanır,
// TR-3 bağı doğrular. `ok` satırı çağıranın işleminde, `denied` satırı ayrı kısa işlemde yazılır.

export type SealedAudit = AuditRecord & { seq: number; prevHash: string; hash: string }

/** Olay çapası alan eylemler (§20.8-1): imza, zarf onayı kararı, karar kabulü/yerini alma, token, passkey, kurtarma. */
export const ANCHOR_ACTIONS: ReadonlySet<string> = new Set([
  'sign',
  'decideApproval',
  'acceptDecision',
  'supersedeDecision',
  'createToken',
  'revokeToken',
  'addCredential',
  'deleteCredential',
  'recoveryUsed',
  'restore',
])

export type DeniedInput = Omit<AuditInput, 'result' | 'reason' | 'payload'> & { deny: Deny }

/** `RAISE(ABORT, 'kod')` ile gelen tetikleyici reddinin kodu (§6.3); tetikleyici hatası değilse null. */
export function triggerAbortCode(err: unknown): string | null {
  const e = err as { code?: string; message?: string }
  if (e?.code !== 'SQLITE_CONSTRAINT_TRIGGER' || typeof e.message !== 'string') return null
  return /^[a-z][a-z0-9_]*$/.test(e.message) ? e.message : null
}

interface BurstState {
  windowStart: number
  suppressed: number
  rowWritten: boolean
}

export interface AuditServiceDeps {
  db: Db
  clock: DomainClock
  ids: IdGen
  logger?: Logger
  spool?: AnchorSpool
}

interface RawRow {
  seq: number
  id: string
  at: string
  actor_kind: 'ceo' | 'agent' | 'system'
  actor_id: string
  token_id: string | null
  via: 'rest' | 'mcp' | 'job' | 'cli'
  action: string
  record_type: string
  record_id: string
  result: 'ok' | 'denied'
  reason: string | null
  before: string | null
  after: string | null
  summary: string
  payload_json: string | null
  request_id: string | null
  prev_hash: string
  hash: string
  hash_v: number
}

export function rowToSealed(r: RawRow): SealedAudit {
  return {
    seq: r.seq,
    id: r.id,
    at: r.at,
    actorKind: r.actor_kind,
    actorId: r.actor_id,
    tokenId: r.token_id,
    via: r.via,
    action: r.action,
    recordType: r.record_type,
    recordId: r.record_id,
    result: r.result,
    reason: r.reason,
    before: r.before,
    after: r.after,
    summary: r.summary,
    payloadJson: r.payload_json,
    requestId: r.request_id,
    prevHash: r.prev_hash,
    hash: r.hash,
  }
}

export class AuditService {
  private readonly db: Db
  private readonly clock: DomainClock
  private readonly ids: IdGen
  private readonly log: Logger | undefined
  private readonly spool: AnchorSpool | undefined
  private readonly bursts = new Map<string, BurstState>()
  private flushScheduled = false

  private readonly selTail
  private readonly insEvent
  private readonly insAnchor
  private readonly selPending
  private readonly markSpooled

  constructor(deps: AuditServiceDeps) {
    this.db = deps.db
    this.clock = deps.clock
    this.ids = deps.ids
    this.log = deps.logger
    this.spool = deps.spool
    this.selTail = this.db.prepare('SELECT seq, hash FROM audit_event ORDER BY seq DESC LIMIT 1')
    this.insEvent = this.db.prepare(
      `INSERT INTO audit_event (id, at, actor_kind, actor_id, token_id, via, action, record_type, record_id, result, reason, before, after, summary, payload_json, request_id, prev_hash, hash, hash_v)
       VALUES (@id, @at, @actor_kind, @actor_id, @token_id, @via, @action, @record_type, @record_id, @result, @reason, @before, @after, @summary, @payload_json, @request_id, @prev_hash, @hash, 1)`,
    )
    this.insAnchor = this.db.prepare('INSERT INTO audit_anchor (event_id, seq, hash, at, kind) VALUES (?, ?, ?, ?, ?)')
    this.selPending = this.db.prepare('SELECT event_id, seq, hash, at, kind FROM audit_anchor WHERE spooled_at IS NULL AND kind IN (\'daily\', \'sign\') ORDER BY seq, event_id')
    this.markSpooled = this.db.prepare('UPDATE audit_anchor SET spooled_at = ? WHERE event_id = ?')
  }

  tail(): { seq: number; hash: string } | null {
    return (this.selTail.get() as { seq: number; hash: string } | undefined) ?? null
  }

  private insertSealed(rec: AuditRecord): SealedAudit {
    const prev = this.tail()?.hash ?? GENESIS_HASH
    const sealed = sealAuditRecord(rec, prev)
    const info = this.insEvent.run({
      id: sealed.id,
      at: sealed.at,
      actor_kind: sealed.actorKind,
      actor_id: sealed.actorId,
      token_id: sealed.tokenId,
      via: sealed.via,
      action: sealed.action,
      record_type: sealed.recordType,
      record_id: sealed.recordId,
      result: sealed.result,
      reason: sealed.reason,
      before: sealed.before,
      after: sealed.after,
      summary: sealed.summary,
      payload_json: sealed.payloadJson,
      request_id: sealed.requestId,
      prev_hash: sealed.prevHash,
      hash: sealed.hash,
    })
    return { ...sealed, seq: Number(info.lastInsertRowid) }
  }

  /**
   * Başarılı eylemin `ok` satırı. Çağıranın işlemi içinde olmalıdır (eylemle birlikte commit ya da birlikte geri
   * alınır, §20.5). `anchor` verilmezse eylem adı `ANCHOR_ACTIONS` içindeyse olay çapası da aynı işlemde kaydedilir.
   */
  append(input: Omit<AuditInput, 'result'> & { result?: 'ok' }, opts: { anchor?: boolean } = {}): SealedAudit {
    if (!this.db.inTransaction) throw new Error('AuditService.append bir işlem içinde çağrılmalı (§20.5)')
    const row = this.insertSealed(buildAuditRecord({ ...input, result: 'ok' }, this.clock, this.ids))
    if (opts.anchor ?? ANCHOR_ACTIONS.has(input.action)) this.recordAnchor(row, 'sign')
    return row
  }

  /**
   * Red: ana işlem ROLLBACK edildikten SONRA çağrılır; ayrı kısa `BEGIN IMMEDIATE … COMMIT` işlemi açar (§20.5).
   * Aynı principal 10 dk içinde 50'yi aşarsa sonraki redler tek `deniedBurst` özet satırına toplanır. Satır yazılmadıysa null.
   */
  appendDenied(input: DeniedInput): SealedAudit | null {
    if (this.db.inTransaction) throw new Error('AuditService.appendDenied açık işlem dışında çağrılmalı (ayrı işlem, §20.5)')
    const { deny, ...rest } = input
    const actor = actorFields(input.principal).actorId
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const now = this.clock.nowIso()
      const state = this.bursts.get(actor)
      const burstOpen = state !== undefined && Date.parse(now) - state.windowStart <= 10 * 60 * 1000
      const recent = (
        this.db.prepare("SELECT at FROM audit_event WHERE actor_id = ? AND result = 'denied' AND action <> 'deniedBurst' ORDER BY seq DESC LIMIT 60").all(actor) as Array<{ at: string }>
      ).map((r) => r.at)
      let out: SealedAudit | null = null
      if (burstOpen || burstDecision(recent, now) === 'summarize') {
        const st = state && burstOpen ? state : { windowStart: Date.parse(now), suppressed: 0, rowWritten: false }
        st.suppressed++
        this.bursts.set(actor, st)
        if (!st.rowWritten) {
          st.rowWritten = true
          out = this.insertSealed(
            buildAuditRecord(
              { principal: input.principal, action: 'deniedBurst', recordType: 'audit', recordId: actor, result: 'denied', reason: 'denied_burst', summary: `Çok sayıda red: ${actor}`, payload: { threshold: 50, windowMinutes: 10 }, requestId: input.requestId ?? null },
              this.clock,
              this.ids,
            ),
          )
        } else {
          this.log?.warn({ actor, suppressed: st.suppressed }, 'denied burst: audit row suppressed')
        }
      } else {
        if (state) this.writeBurstSummary(actor, state)
        this.bursts.delete(actor)
        out = this.insertSealed(buildAuditRecord({ ...rest, result: 'denied', reason: deny.reason, payload: denialPayload(deny) }, this.clock, this.ids))
      }
      this.db.exec('COMMIT')
      return out
    } catch (e) {
      if (this.db.inTransaction) this.db.exec('ROLLBACK')
      throw e
    }
  }

  /** Süresi dolmuş seli kapatan özet satırı (`deniedBurst`, sayım); saatlik temizlik işi çağırır. */
  flushBursts(): number {
    const nowMs = Date.parse(this.clock.nowIso())
    let written = 0
    for (const [actor, st] of [...this.bursts]) {
      if (nowMs - st.windowStart <= 10 * 60 * 1000) continue
      this.bursts.delete(actor)
      if (st.suppressed <= 1) continue
      this.db.exec('BEGIN IMMEDIATE')
      try {
        this.writeBurstSummary(actor, st)
        this.db.exec('COMMIT')
        written++
      } catch (e) {
        if (this.db.inTransaction) this.db.exec('ROLLBACK')
        throw e
      }
    }
    return written
  }

  /** Sel penceresi kapanınca bastırılan redlerin sayısını tek satırda yazar (çağıranın işleminde). */
  private writeBurstSummary(actor: string, st: BurstState): void {
    if (st.suppressed <= 1) return
    this.insertSealed(
      buildAuditRecord(
        { principal: { kind: 'system', job: 'audit' }, action: 'deniedBurst', recordType: 'audit', recordId: actor, result: 'denied', reason: 'denied_burst_summary', summary: `Red seli özeti: ${actor}`, payload: { count: st.suppressed } },
        this.clock,
        this.ids,
      ),
    )
  }

  /** `audit_anchor` iç kaydı (yeniden deneme için); çağıranın işleminde. Spool yazımı commit sonrası `flushAnchors`. */
  recordAnchor(row: Pick<SealedAudit, 'seq' | 'hash' | 'at' | 'id'>, kind: AnchorKind, eventId: string = row.id): void {
    if (!this.db.inTransaction) throw new Error('recordAnchor bir işlem içinde çağrılmalı')
    this.insAnchor.run(eventId, row.seq, row.hash, row.at, kind)
    this.scheduleFlush()
  }

  /** Saatlik çapa (§20.8-1): zincirin son halkası `kind='daily'` olarak kaydedilir ve spool'a yazılır. Boş zincirde null. */
  periodicAnchor(): { seq: number; hash: string } | null {
    const t = this.tail()
    if (!t) return null
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.insAnchor.run(this.ids.next('an'), t.seq, t.hash, this.clock.nowIso(), 'daily')
      this.db.exec('COMMIT')
    } catch (e) {
      if (this.db.inTransaction) this.db.exec('ROLLBACK')
      throw e
    }
    this.flushAnchors()
    return t
  }

  /** Bekleyen çapaları spool'a yazar; yazılamayan satır bekler, sonraki çağrıda yeniden denenir. Yazılan sayıyı döner. */
  flushAnchors(): number {
    if (!this.spool || this.db.inTransaction) return 0
    const pending = this.selPending.all() as Array<{ event_id: string; seq: number; hash: string; at: string; kind: AnchorKind }>
    let n = 0
    for (const p of pending) {
      try {
        this.spool.write({ seq: p.seq, hash: p.hash, at: p.at, kind: p.kind, event_id: p.event_id })
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code
        if (code === 'ANCHOR_ENTRY_INVALID') {
          this.log?.error({ err: e, seq: p.seq }, 'anchor spool entry refused by allowlist')
          continue // izin listesi dışı satır diğerlerini tıkamaz; işaretlenmez
        }
        if (code !== 'EEXIST') {
          this.log?.error({ err: e, seq: p.seq }, 'anchor spool write failed; will retry')
          break
        }
        // EEXIST: dosya zaten yazılmış (önceki deneme yarıda kalmış); işaretle.
      }
      this.markSpooled.run(this.clock.nowIso(), p.event_id)
      n++
    }
    return n
  }

  private scheduleFlush(): void {
    if (!this.spool || this.flushScheduled) return
    this.flushScheduled = true
    const tick = (): void => {
      if (this.db.inTransaction) return void setImmediate(tick)
      this.flushScheduled = false
      try {
        this.flushAnchors()
      } catch (e) {
        this.log?.error({ err: e }, 'anchor flush failed')
      }
    }
    setImmediate(tick)
  }

  /** Listeleme/tanı: seq aralığı. */
  range(fromSeqExclusive: number, limit: number): SealedAudit[] {
    return (this.db.prepare('SELECT * FROM audit_event WHERE seq > ? ORDER BY seq LIMIT ?').all(fromSeqExclusive, limit) as RawRow[]).map(rowToSealed)
  }
}

import type { Logger } from 'pino'
import { buildAuditRecord, burstDecision, denialPayload, actorFields, sealAuditRecord, GENESIS_HASH, type AuditInput, type AuditRecord, type Clock as DomainClock, type Deny, type IdGen } from '@tabtab/domain'
import { asyncOf, detached, runInContext } from '../db/async.js'
import type { Db } from '../db/connection.js'
import { triggerAbortCode } from '../db/dialect.js'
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

export { triggerAbortCode }

const noop = (): void => undefined

interface BurstState {
  windowStart: number
  suppressed: number
  rowWritten: boolean
}

/** Bir redde yazılacaklar ve sel durumunun yeni hali (`next` yoksa silinir). Harita ancak satırlar yazılınca değişir. */
interface DenialPlan {
  summary: AuditRecord | null
  row: AuditRecord | null
  next: BurstState | null
}

const SELECT_TAIL = 'SELECT seq, hash FROM audit_event ORDER BY seq DESC LIMIT 1'
const INSERT_EVENT = `INSERT INTO audit_event (id, at, actor_kind, actor_id, token_id, via, action, record_type, record_id, result, reason, before, after, summary, payload_json, request_id, prev_hash, hash, hash_v)
  VALUES (@id, @at, @actor_kind, @actor_id, @token_id, @via, @action, @record_type, @record_id, @result, @reason, @before, @after, @summary, @payload_json, @request_id, @prev_hash, @hash, 1)
  RETURNING seq`
const INSERT_ANCHOR = 'INSERT INTO audit_anchor (event_id, seq, hash, at, kind) VALUES (?, ?, ?, ?, ?)'
const SELECT_PENDING = "SELECT event_id, seq, hash, at, kind FROM audit_anchor WHERE spooled_at IS NULL AND kind IN ('daily', 'sign') ORDER BY seq, event_id"
const MARK_SPOOLED = 'UPDATE audit_anchor SET spooled_at = ? WHERE event_id = ?'
const RECENT_DENIALS = "SELECT at FROM audit_event WHERE actor_id = ? AND result = 'denied' AND action <> 'deniedBurst' ORDER BY seq DESC LIMIT 60"

type PendingAnchor = { event_id: string; seq: number; hash: string; at: string; kind: AnchorKind }

function insertParams(sealed: ReturnType<typeof sealAuditRecord>) {
  return {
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
  }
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
  /** Aynı işlemdeki `appendAsync` çağrılarının sırası. */
  private chain: Promise<void> | undefined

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
    this.selTail = this.db.prepare(SELECT_TAIL)
    this.insEvent = this.db.prepare(INSERT_EVENT)
    this.insAnchor = this.db.prepare(INSERT_ANCHOR)
    this.selPending = this.db.prepare(SELECT_PENDING)
    this.markSpooled = this.db.prepare(MARK_SPOOLED)
  }

  tail(): { seq: number; hash: string } | null {
    return (this.selTail.get() as { seq: number; hash: string } | undefined) ?? null
  }

  private insertSealed(rec: AuditRecord): SealedAudit {
    const prev = this.tail()?.hash ?? GENESIS_HASH
    const sealed = sealAuditRecord(rec, prev)
    const { seq } = this.insEvent.get(insertParams(sealed)) as { seq: number }
    return { ...sealed, seq }
  }

  private async insertSealedAsync(rec: AuditRecord): Promise<SealedAudit> {
    const db = asyncOf(this.db)
    const prev = ((await db.get(SELECT_TAIL)) as { hash: string } | undefined)?.hash ?? GENESIS_HASH
    const sealed = sealAuditRecord(rec, prev)
    const { seq } = (await db.get(INSERT_EVENT, insertParams(sealed))) as { seq: number }
    return { ...sealed, seq }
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
   * `append`'in async ikizi. Aynı işlemdeki paralel çağrılar çağrı sırasına girer: ikisi de aynı halkayı okuyup zinciri
   * çatallayamaz (spec-0031 Ek E). Kimlik ve zaman çağrı anında alınır.
   */
  async appendAsync(input: Omit<AuditInput, 'result'> & { result?: 'ok' }, opts: { anchor?: boolean } = {}): Promise<SealedAudit> {
    if (!asyncOf(this.db).inTx()) throw new Error('AuditService.appendAsync bir işlem içinde çağrılmalı (§20.5)')
    const rec = buildAuditRecord({ ...input, result: 'ok' }, this.clock, this.ids)
    const previous = this.chain
    let release = noop
    this.chain = new Promise<void>((r) => (release = r))
    try {
      await previous
      const row = await this.insertSealedAsync(rec)
      if (opts.anchor ?? ANCHOR_ACTIONS.has(input.action)) await this.recordAnchorAsync(row, 'sign')
      return row
    } finally {
      release()
    }
  }

  /**
   * Red: ana işlem ROLLBACK edildikten SONRA çağrılır; ayrı kısa `BEGIN IMMEDIATE … COMMIT` işlemi açar (§20.5).
   * Aynı principal 10 dk içinde 50'yi aşarsa sonraki redler tek `deniedBurst` özet satırına toplanır. Satır yazılmadıysa null.
   */
  appendDenied(input: DeniedInput): SealedAudit | null {
    if (this.db.inTransaction) throw new Error('AuditService.appendDenied açık işlem dışında çağrılmalı (ayrı işlem, §20.5)')
    const actor = actorFields(input.principal).actorId
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const now = this.clock.nowIso()
      const recent = (this.db.prepare(RECENT_DENIALS).all(actor) as Array<{ at: string }>).map((r) => r.at)
      const plan = this.planDenial(input, actor, this.bursts.get(actor), now, recent)
      if (plan.summary) this.insertSealed(plan.summary)
      const out = plan.row ? this.insertSealed(plan.row) : null
      this.db.exec('COMMIT')
      this.setBurst(actor, plan.next)
      return out
    } catch (e) {
      if (this.db.inTransaction) this.db.exec('ROLLBACK')
      throw e
    }
  }

  /** `appendDenied`'in async ikizi; `aux`: reddin kendisi yüzünden yeniden denetim koşup ret kaydı kaybolmaz. */
  async appendDeniedAsync(input: DeniedInput): Promise<SealedAudit | null> {
    const db = asyncOf(this.db)
    if (db.inTx()) throw new Error('AuditService.appendDeniedAsync açık işlem dışında çağrılmalı (ayrı işlem, §20.5)')
    const actor = actorFields(input.principal).actorId
    let undo: (() => void) | null = null
    try {
      return await db.tx(
        async () => {
          const now = this.clock.nowIso()
          const recent = ((await db.all(RECENT_DENIALS, [actor])) as Array<{ at: string }>).map((r) => r.at)
          const before = this.bursts.get(actor)
          const plan = this.planDenial(input, actor, before, now, recent)
          if (plan.summary) await this.insertSealedAsync(plan.summary)
          const out = plan.row ? await this.insertSealedAsync(plan.row) : null
          this.setBurst(actor, plan.next)
          undo = () => this.setBurst(actor, before ?? null)
          return out
        },
        { aux: true },
      )
    } catch (e) {
      // COMMIT düştüyse bastırılan sayı kaybolmasın.
      ;(undo as (() => void) | null)?.()
      throw e
    }
  }

  private setBurst(actor: string, state: BurstState | null): void {
    if (state) this.bursts.set(actor, state)
    else this.bursts.delete(actor)
  }

  private planDenial(input: DeniedInput, actor: string, state: BurstState | undefined, now: string, recent: string[]): DenialPlan {
    const { deny, ...rest } = input
    const burstOpen = state !== undefined && Date.parse(now) - state.windowStart <= 10 * 60 * 1000
    if (burstOpen || burstDecision(recent, now) === 'summarize') {
      const next = state && burstOpen ? { ...state } : { windowStart: Date.parse(now), suppressed: 0, rowWritten: false }
      next.suppressed++
      if (next.rowWritten) {
        this.log?.warn({ actor, suppressed: next.suppressed }, 'denied burst: audit row suppressed')
        return { summary: null, row: null, next }
      }
      next.rowWritten = true
      const row = buildAuditRecord(
        { principal: input.principal, action: 'deniedBurst', recordType: 'audit', recordId: actor, result: 'denied', reason: 'denied_burst', summary: `Çok sayıda red: ${actor}`, payload: { threshold: 50, windowMinutes: 10 }, requestId: input.requestId ?? null },
        this.clock,
        this.ids,
      )
      return { summary: null, row, next }
    }
    const summary = state ? this.burstSummary(actor, state) : null
    return { summary, row: buildAuditRecord({ ...rest, result: 'denied', reason: deny.reason, payload: denialPayload(deny) }, this.clock, this.ids), next: null }
  }

  /** Süresi dolmuş seli kapatan özet satırı (`deniedBurst`, sayım); saatlik temizlik işi çağırır. */
  async flushBursts(): Promise<number> {
    const db = asyncOf(this.db)
    const nowMs = Date.parse(this.clock.nowIso())
    let written = 0
    for (const [actor, st] of [...this.bursts]) {
      if (nowMs - st.windowStart <= 10 * 60 * 1000) continue
      // `await`'ten önce al; beklerken aynı aktör yeniden sayılabilir.
      this.bursts.delete(actor)
      if (st.suppressed <= 1) continue
      try {
        await db.tx(async () => void (await this.insertSealedAsync(this.burstSummary(actor, st)!)))
        written++
      } catch (e) {
        if (!this.bursts.has(actor)) this.bursts.set(actor, st)
        throw e
      }
    }
    return written
  }

  /** Sel penceresi kapanınca bastırılan redlerin sayısını taşıyan tek satır; bastırılan yoksa null. */
  private burstSummary(actor: string, st: BurstState): AuditRecord | null {
    if (st.suppressed <= 1) return null
    return buildAuditRecord(
      { principal: { kind: 'system', job: 'audit' }, action: 'deniedBurst', recordType: 'audit', recordId: actor, result: 'denied', reason: 'denied_burst_summary', summary: `Red seli özeti: ${actor}`, payload: { count: st.suppressed } },
      this.clock,
      this.ids,
    )
  }

  /** `audit_anchor` iç kaydı (yeniden deneme için); çağıranın işleminde. Spool yazımı commit sonrası `flushAnchors`. */
  recordAnchor(row: Pick<SealedAudit, 'seq' | 'hash' | 'at' | 'id'>, kind: AnchorKind, eventId: string = row.id): void {
    if (!this.db.inTransaction) throw new Error('recordAnchor bir işlem içinde çağrılmalı')
    this.insAnchor.run(eventId, row.seq, row.hash, row.at, kind)
    this.scheduleFlush()
  }

  async recordAnchorAsync(row: Pick<SealedAudit, 'seq' | 'hash' | 'at' | 'id'>, kind: AnchorKind, eventId: string = row.id): Promise<void> {
    const db = asyncOf(this.db)
    if (!db.inTx()) throw new Error('recordAnchorAsync bir işlem içinde çağrılmalı')
    await db.run(INSERT_ANCHOR, [eventId, row.seq, row.hash, row.at, kind])
    this.scheduleFlush()
  }

  /** Saatlik çapa (§20.8-1): zincirin son halkası `kind='daily'` olarak kaydedilir ve spool'a yazılır. Boş zincirde null. */
  async periodicAnchor(): Promise<{ seq: number; hash: string } | null> {
    const db = asyncOf(this.db)
    const t = await db.tx(async () => {
      const tail = ((await db.get(SELECT_TAIL)) as { seq: number; hash: string } | undefined) ?? null
      if (tail) await db.run(INSERT_ANCHOR, [this.ids.next('an'), tail.seq, tail.hash, this.clock.nowIso(), 'daily'])
      return tail
    })
    if (t) await this.flushAnchorsAsync()
    return t
  }

  /** Bekleyen çapaları spool'a yazar; yazılamayan satır bekler, sonraki çağrıda yeniden denenir. Yazılan sayıyı döner. */
  flushAnchors(): number {
    if (!this.spool || this.db.inTransaction) return 0
    let n = 0
    for (const p of this.selPending.all() as PendingAnchor[]) {
      const state = this.spoolOne(p)
      if (state === 'stop') break
      if (state === 'skip') continue
      this.markSpooled.run(this.clock.nowIso(), p.event_id)
      n++
    }
    return n
  }

  async flushAnchorsAsync(): Promise<number> {
    const db = asyncOf(this.db)
    if (!this.spool || db.inTx()) return 0
    let n = 0
    for (const p of (await db.all(SELECT_PENDING)) as PendingAnchor[]) {
      const state = this.spoolOne(p)
      if (state === 'stop') break
      if (state === 'skip') continue
      await db.run(MARK_SPOOLED, [this.clock.nowIso(), p.event_id])
      n++
    }
    return n
  }

  /** `done`: spool'da (yeni ya da önceden) · `skip`: reddedildi, işaretlenmez · `stop`: yazılamadı, sonra yeniden denenir. */
  private spoolOne(p: PendingAnchor): 'done' | 'skip' | 'stop' {
    try {
      this.spool!.write({ seq: p.seq, hash: p.hash, at: p.at, kind: p.kind, event_id: p.event_id })
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (code === 'ANCHOR_ENTRY_INVALID') {
        this.log?.error({ err: e, seq: p.seq }, 'anchor spool entry refused by allowlist')
        return 'skip' // izin listesi dışı satır diğerlerini tıkamaz
      }
      if (code !== 'EEXIST') {
        this.log?.error({ err: e, seq: p.seq }, 'anchor spool write failed; will retry')
        return 'stop'
      }
      // EEXIST: dosya zaten yazılmış (önceki deneme yarıda kalmış); işaretlenir.
    }
    return 'done'
  }

  private scheduleFlush(): void {
    if (!this.spool || this.flushScheduled) return
    this.flushScheduled = true
    const tick = (): void => {
      this.flushScheduled = false
      runInContext({ kind: 'system', name: 'audit' }, () => this.flushAnchorsAsync()).catch((e: unknown) => this.log?.error({ err: e }, 'anchor flush failed'))
    }
    // İşlemden kurulan zamanlayıcı kapanmış işlemin bağlamını miras almasın (spec-0031 K6).
    detached(this.db, () => setImmediate(tick))
  }

  /** Listeleme/tanı: seq aralığı. */
  range(fromSeqExclusive: number, limit: number): SealedAudit[] {
    return (this.db.prepare('SELECT * FROM audit_event WHERE seq > ? ORDER BY seq LIMIT ?').all(fromSeqExclusive, limit) as RawRow[]).map(rowToSealed)
  }
}

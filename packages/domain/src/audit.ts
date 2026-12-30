/**
 * Denetim olayı üretimi ve red sınıflandırması (K-30, spec-0001 §6.1, §20.5). Saf: veritabanı yazımı serviste.
 * Zaman ve kimlik `Clock`/`IdGen` portlarından gelir.
 */
import { auditHash, canonicalJson, GENESIS_HASH } from './hash.js'
import type { Clock, IdGen } from './ports.js'
import type { Deny, ErrorCode, FieldIssue } from './result.js'
import type { AuditEvent, Principal } from './types.js'

export type AuditVia = 'rest' | 'mcp' | 'job' | 'cli'
export type AuditOutcome = 'ok' | 'denied'

/** `audit_event` satırı (§6.1). `seq`, `prevHash` ve `hash` kayıt yazılırken eklenir (`sealAuditRecord`). */
export interface AuditRecord {
  id: string
  at: string
  actorKind: 'ceo' | 'agent' | 'system'
  actorId: string
  tokenId: string | null
  via: AuditVia
  action: string
  recordType: string
  recordId: string
  result: AuditOutcome
  reason: string | null
  before: string | null
  after: string | null
  summary: string
  payloadJson: string | null
  requestId: string | null
  prevHash?: string
  hash?: string
}

export interface AuditInput {
  principal: Principal
  via?: AuditVia
  action: string
  recordType: string
  recordId: string
  result: AuditOutcome
  reason?: string | null
  before?: unknown
  after?: unknown
  summary: string
  payload?: unknown
  requestId?: string | null
}

/** Aktör alanları principal'dan türetilir; gövdeden gelmez. */
export function actorFields(p: Principal): Pick<AuditRecord, 'actorKind' | 'actorId' | 'tokenId'> {
  if (p.kind === 'ceo') return { actorKind: 'ceo', actorId: 'ceo', tokenId: null }
  if (p.kind === 'agent') return { actorKind: 'agent', actorId: p.agentId, tokenId: p.tokenId }
  return { actorKind: 'system', actorId: `system:${p.job}`, tokenId: null }
}

const MAX_DIFF_BYTES = 4096
const REDACT_KEYS = new Set(['token', 'tokenHash', 'password', 'secret', 'sessionId', 'csrfToken', 'assertion', 'enrollCode', 'recoveryCode', 'authorization'])

/** Redact listesindeki anahtarların değerini `[gizli]` yapar (iç içe). */
export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, REDACT_KEYS.has(k) ? '[gizli]' : redact(v)]))
  }
  return value
}

/**
 * Kısa fark JSON'u (§20.5): yalnız değişen alanlar; `body` gibi büyük alanlar `<alan>Hash` ile yer değiştirir
 * (çağıran `bodyHash` verir). 4 KB'ı aşarsa `{truncated:true, keys:[...]}`; `keep` alanları (kısa olmalı) kesmede de kalır.
 * Sınırı aşan taraf, verilmişse, kesmeden önce `compact` ile küçültülür. Değişiklik yoksa null.
 */
export function diffJson(before: Record<string, unknown> | null, after: Record<string, unknown> | null, keep: readonly string[] = [], compact?: (side: Record<string, unknown>) => Record<string, unknown>): { before: string | null; after: string | null } {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])
  const b: Record<string, unknown> = {}
  const a: Record<string, unknown> = {}
  for (const k of keys) {
    const bv = before?.[k]
    const av = after?.[k]
    if (canonicalJson(bv === undefined ? null : bv) === canonicalJson(av === undefined ? null : av)) continue
    if (bv !== undefined) b[k] = bv
    if (av !== undefined) a[k] = av
  }
  const enc = (o: Record<string, unknown>, other: Record<string, unknown>) => {
    if (!Object.keys(o).length && !Object.keys(other).length) return null
    let side = o
    let s = canonicalJson(redact(side))
    if (s.length > MAX_DIFF_BYTES && compact) {
      side = compact(side)
      s = canonicalJson(redact(side))
    }
    if (s.length <= MAX_DIFF_BYTES) return s
    const kept = Object.fromEntries(keep.filter((k) => k in side).map((k) => [k, side[k]]))
    return canonicalJson(redact({ ...kept, truncated: true, keys: Object.keys(side) }))
  }
  return { before: enc(b, a), after: enc(a, b) }
}

/** Olay üretir (saf). `ok` satırı ana işlemle, `denied` satırı ayrı işlemde yazılır (servis). */
export function buildAuditRecord(i: AuditInput, clock: Clock, ids: IdGen): AuditRecord {
  const asText = (v: unknown): string | null => (v === undefined || v === null ? null : typeof v === 'string' ? v : canonicalJson(redact(v)))
  return {
    id: ids.next('au'),
    at: clock.nowIso(),
    ...actorFields(i.principal),
    via: i.via ?? (i.principal.kind === 'agent' ? (i.principal.via ?? 'rest') : i.principal.kind === 'system' ? 'job' : 'rest'),
    action: i.action,
    recordType: i.recordType,
    recordId: i.recordId,
    result: i.result,
    reason: i.reason ?? null,
    before: asText(i.before),
    after: asText(i.after),
    summary: i.summary,
    payloadJson: i.payload === undefined ? null : canonicalJson(redact(i.payload)),
    requestId: i.requestId ?? null,
  }
}

/** Hash'e giren alanlar (§6.1). Sıra önemsizdir (JCS). */
function hashed(r: AuditRecord) {
  return {
    id: r.id,
    at: r.at,
    actor_kind: r.actorKind,
    actor_id: r.actorId,
    token_id: r.tokenId,
    via: r.via,
    action: r.action,
    record_type: r.recordType,
    record_id: r.recordId,
    result: r.result,
    reason: r.reason,
    before: r.before,
    after: r.after,
    summary: r.summary,
    payload_json: r.payloadJson,
  }
}

/** Zincire bağlar: `hash = sha256_hex(prev_hash ‖ canonical_json(alanlar))`. */
export function sealAuditRecord(r: AuditRecord, prevHash: string = GENESIS_HASH): AuditRecord & { prevHash: string; hash: string } {
  return { ...r, prevHash, hash: auditHash(prevHash, hashed(r)) }
}

/** Zinciri doğrular; ilk bozuk satırın dizinini (yoksa -1) döner. */
export function verifyAuditChain(rows: Array<AuditRecord & { prevHash: string; hash: string }>): number {
  let prev = GENESIS_HASH
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    if (r.prevHash !== prev || r.hash !== auditHash(prev, hashed(r))) return i
    prev = r.hash
  }
  return -1
}

/* ---------- red sınıflandırması (§20.5) ---------- */

export type DenialClass = 'row' | 'counter'

const COUNTER_ONLY = new Set<ErrorCode>(['unauthenticated', 'bad_request', 'ambiguous_auth', 'bad_cursor', 'precondition_failed', 'unsupported_media_type', 'precondition_required', 'idempotency_required', 'rate_limited', 'csrf', 'origin', 'maintenance', 'not_ready'])

/**
 * Hangi redler `denied` satırı yazar?
 * - 403 (yetki, kapsam, self_review, webauthn_required, customer_view_readonly): evet.
 * - 409 rule_violation / version_conflict / approval_stale: evet.
 * - 422 validation_failed, assertion_invalid (ve hidden_characters): evet; payload yalnız alan yolları ve kodlar.
 * - 404: yalnız kimliği doğrulanmış principal'ın YAZMA uçlarında.
 * - 401/400/412/415/421/428/429, CSRF/Origin: hayır (sayaç + warn log).
 */
export function classifyDenial(d: Deny, ctx: { authenticated: boolean; write: boolean }): DenialClass {
  if (!ctx.authenticated) return 'counter'
  if (COUNTER_ONLY.has(d.code)) return 'counter'
  if (d.status === 404) return ctx.write ? 'row' : 'counter'
  if (d.status === 403 || d.status === 409 || d.status === 422) return 'row'
  return 'counter'
}

/** `payload_json` için güvenli içerik: alan hatalarında yalnız yol ve kod (değer asla). */
export function denialPayload(d: Deny): { code: string; fields?: FieldIssue[] } {
  const code = d.sub ?? d.code
  return d.fields?.length ? { code, fields: d.fields.map((f) => ({ path: f.path, code: f.code })) } : { code }
}

/** Red olayı: `result='denied'`, gerekçe + güvenli payload. */
export function buildDeniedRecord(i: Omit<AuditInput, 'result' | 'reason' | 'payload'> & { deny: Deny }, clock: Clock, ids: IdGen): AuditRecord {
  return buildAuditRecord({ ...i, result: 'denied', reason: i.deny.reason, payload: denialPayload(i.deny) }, clock, ids)
}

export const BURST_LIMIT = 50
export const BURST_WINDOW_MS = 10 * 60 * 1000

/**
 * Seli sınırlama (§20.5): aynı principal'ın pencere içindeki `denied` sayısı sınırı aşarsa sonraki redler
 * tek özet satırına (`deniedBurst`, sayım) toplanır. `recentDeniedAt` ISO zamanlarıdır.
 */
export function burstDecision(recentDeniedAt: string[], nowIso: string): 'row' | 'summarize' {
  const now = Date.parse(nowIso)
  const inWindow = recentDeniedAt.filter((t) => now - Date.parse(t) <= BURST_WINDOW_MS).length
  return inWindow > BURST_LIMIT ? 'summarize' : 'row'
}

/** Mock arayüzün Türkçe denetim kaydına çevirir (denetim sekmesi). */
export function toMockAuditEvent(r: AuditRecord): AuditEvent {
  return {
    id: r.id,
    at: r.at,
    actor: r.actorKind === 'agent' ? r.actorId : r.actorKind === 'ceo' ? 'ceo' : r.actorId,
    action: r.action,
    recordType: r.recordType,
    recordId: r.recordId,
    summary: r.result === 'denied' ? (r.reason ?? r.summary) : r.summary,
    before: r.before,
    after: r.after,
    result: r.result === 'ok' ? 'başarılı' : 'reddedildi',
  }
}

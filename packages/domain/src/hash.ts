/**
 * Özet, kanonik JSON ve imza challenge'ları (spec-0001 §6.1, §10.3, §20.11, §20.12 KC-7).
 * Senkron ve saftır; tarayıcı ve sunucu aynı kodu çalıştırır. Tek bağımlılık: @noble/hashes.
 */
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'

/** Alan ayracı `‖` (U+001F). */
export const SEP = '\x1f'

/** Spec gövdesini depolama biçimine getirir: NFC + `\n` (A-15). `bodyHash` bu metnin baytlarından alınır. */
export function normalizeBody(text: string): string {
  return text.replace(/\r\n?/g, '\n').normalize('NFC')
}

/** SHA-256 (küçük harf hex, 64 karakter) metnin UTF-8 baytlarından. Metni değiştirmez; depolanan gövde verilmelidir. */
export function hashBody(text: string): string {
  return bytesToHex(sha256(utf8ToBytes(text)))
}

export const sha256Hex = hashBody

/**
 * RFC 8785 (JCS) kanonik JSON: anahtarlar UTF-16 kod birimi sırasıyla, boşluksuz, sayılar ECMAScript biçiminde.
 * Dizgeler değiştirilmez (NFC uygulanmaz, KC-7). `undefined` nesne alanları atlanır; NaN/Infinity ve işlev hatadır.
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return 'null'
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false'
    case 'number':
      if (!Number.isFinite(value)) throw new TypeError('canonicalJson: sonlu olmayan sayı')
      return Object.is(value, -0) ? '0' : JSON.stringify(value)
    case 'string':
      return JSON.stringify(value)
    case 'object': {
      if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v === undefined ? null : v)).join(',')}]`
      const obj = value as Record<string, unknown>
      const keys = Object.keys(obj)
        .filter((k) => obj[k] !== undefined)
        .sort()
      return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`
    }
    default:
      throw new TypeError(`canonicalJson: desteklenmeyen tür (${typeof value})`)
  }
}

/** Challenge = sha256(önek ‖ alanlar), alanlar `\x1f` ile birleşir (§20.11). Ham 32 bayt döner. */
export function challengeBytes(prefix: string, fields: ReadonlyArray<string | number>): Uint8Array {
  return sha256(utf8ToBytes([prefix, ...fields.map(String)].join(SEP)))
}

/** Spec imzası: `tabtab-sign-v1‖specId‖versionN‖bodyHash‖nonce` (§10.3). */
export function signChallenge(i: { specId: string; versionN: number; bodyHash: string; nonce: string }): Uint8Array {
  return challengeBytes('tabtab-sign-v1', [i.specId, i.versionN, i.bodyHash, i.nonce])
}

/** Zarf onayı kararı (§20.11). `evidence` JCS ile özetlenir. */
export function approveChallenge(i: {
  approvalId: string
  type: string
  decision: 'approved' | 'rejected'
  projectId: string
  specId: string | null
  action: string
  impact: string
  reversible: boolean
  evidence: unknown
  nonce: string
}): Uint8Array {
  const body = hashBody([i.action, i.impact, String(i.reversible)].join(SEP))
  return challengeBytes('tabtab-approve-v1', [i.approvalId, i.type, i.decision, i.projectId, i.specId ?? '', body, hashBody(canonicalJson(i.evidence)), i.nonce])
}

/** Karar kabulü / yerini alma (§20.11). `target` = seçenek id'si ya da yeni kararın JCS özeti. */
export function decideChallenge(i: { decisionId: string; action: 'accept' | 'supersede'; optionId?: string; newDecision?: unknown; nonce: string }): Uint8Array {
  const target = i.action === 'accept' ? (i.optionId ?? '') : hashBody(canonicalJson(i.newDecision ?? null))
  return challengeBytes('tabtab-decide-v1', [i.decisionId, i.action, target, i.nonce])
}

/** Token oluşturma (§20.11). */
export function tokenChallenge(i: { agentId: string; scopes: string[]; projects: string[] | '*'; ttlDays: number; nonce: string }): Uint8Array {
  return challengeBytes('tabtab-token-v1', [i.agentId, hashBody(canonicalJson({ scopes: i.scopes, projects: i.projects, ttlDays: i.ttlDays })), i.nonce])
}

/** Passkey ekleme/silme (§20.11). */
export function credChallenge(i: { action: 'add' | 'remove'; credentialId?: string; nonce: string }): Uint8Array {
  return challengeBytes('tabtab-cred-v1', [i.action, i.credentialId ?? '', i.nonce])
}

/** Onay politikası değişikliği (WP-14): kapsam (`*` ya da proje id), tür, yeni kip (`inherit` = geçersiz kılmayı kaldır). */
export function policyChallenge(i: { scope: string; kind: string; mode: string; nonce: string }): Uint8Array {
  return challengeBytes('tabtab-policy-v1', [i.scope, i.kind, i.mode, i.nonce])
}

/** İmza kaynağı değişikliği (spec-0046): çözümlenmiş proje kimliği, güncel değer, hedef değer. */
export function signatureSourceChallenge(i: { projectId: string; from: string; to: string; nonce: string }): Uint8Array {
  return challengeBytes('tabtab-signature-source-v1', [i.projectId, i.from, i.to, i.nonce])
}

/** Denetim zinciri: `sha256_hex(prev_hash ‖ canonical_json(olay))` (§6.1; birleştirme ayraçsız, ilk satırda prev = 64 sıfır). */
export const GENESIS_HASH = '0'.repeat(64)
export function auditHash(prevHash: string, event: unknown): string {
  return hashBody(prevHash + canonicalJson(event))
}

export const toHex = bytesToHex

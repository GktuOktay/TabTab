import { createHash } from 'node:crypto'
import type { Async } from '../db/async.js'
import { proofSpecId, type SignatureRow, type SpecRepo } from './repo.js'

// Oturum imzası (ADR-0008): süper adminin giriş oturumuyla attığı imza. Kanıt = imza anındaki oturumun özeti (sha256) +
// (specId, sürüm, gövde özeti, zaman) üzerinden sha256; `sig` bunu saklar. Gövde 1 karakter değişirse imza zaten
// `signature_current_only` / `body_hash` eşitliğiyle düşer; ayrıca saklanan alanlar kurcalanırsa özet tutmaz.

export function sessionDigest(a: { sessionHash: string; specId: string; versionN: number; bodyHash: string; at: string }): Buffer {
  return createHash('sha256').update(`tabtab-session-sign-v1|${a.sessionHash}|${a.specId}|${a.versionN}|${a.bodyHash}|${a.at}`).digest()
}

export function sessionClientData(sessionHash: string): Buffer {
  return Buffer.from(JSON.stringify({ kind: 'session', sessionHash }))
}

/** `signatureValid` (oturum): saklanan özet yeniden hesapla eşit + imzalayan kullanıcı (süper admin) hâlâ var. */
export async function sessionSignatureValid(repo: Async<SpecRepo>, sig: SignatureRow): Promise<boolean> {
  try {
    const { sessionHash } = JSON.parse(sig.client_data_json.toString()) as { sessionHash?: string }
    if (typeof sessionHash !== 'string') return false
    const want = sessionDigest({ sessionHash, specId: proofSpecId(sig), versionN: sig.version_n, bodyHash: sig.body_hash, at: sig.at })
    return want.equals(sig.sig) && (await repo.adminExists())
  } catch {
    return false
  }
}

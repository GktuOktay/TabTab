import { verifyAuthenticationResponse } from '@simplewebauthn/server'
import { signChallenge } from '@tabtab/domain'
import { b64url } from '../auth/crypto.js'
import type { Async } from '../db/async.js'
import { proofSpecId, type SignatureRow, type SpecRepo } from './repo.js'

/**
 * İmzanın WebAuthn kanıtını saklanan baytlardan yeniden doğrular (§10.3 `signatureValid`): challenge (specId, versionN,
 * bodyHash, nonce) yeniden hesaplanır, assertion kayıtlı passkey açık anahtarı ve imza anındaki origin/rpId ile doğrulanır.
 * Passkey iptali geçmiş imzayı geçersiz kılmaz (§20.9; `public_key` silinmez).
 */
export async function webauthnSignatureValid(repo: Async<SpecRepo>, sig: SignatureRow): Promise<boolean> {
  const cred = await repo.credential(sig.credential_id)
  if (!cred) return false
  try {
    const r = await verifyAuthenticationResponse({
      response: {
        id: sig.credential_id,
        rawId: sig.credential_id,
        type: 'public-key',
        response: { clientDataJSON: b64url(sig.client_data_json), authenticatorData: b64url(sig.authenticator_data), signature: b64url(sig.sig) },
        clientExtensionResults: {},
      },
      expectedChallenge: b64url(signChallenge({ specId: proofSpecId(sig), versionN: sig.version_n, bodyHash: sig.body_hash, nonce: sig.nonce })),
      expectedOrigin: sig.origin,
      expectedRPID: sig.rp_id,
      expectedType: 'webauthn.get',
      requireUserVerification: true,
      credential: { id: sig.credential_id, publicKey: new Uint8Array(cred.public_key), counter: 0 },
    })
    return r.verified
  } catch {
    return false
  }
}

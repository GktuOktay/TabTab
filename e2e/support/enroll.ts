import type { Page } from '@playwright/test'

/**
 * Kayıt akışı API üzerinden (sayfa içi `fetch` + `navigator.credentials.create`), `response` yalnız sözleşmedeki alanlarla.
 * Arayüz akışı (`/kurulum`) Chrome'un `publicKey`/`publicKeyAlgorithm`/`authenticatorData` alanlarını da gönderir ve sözleşmenin
 * `AttestationResponse.response` (strict) şeması bunları reddeder (422): bu durumda global kurulum bu yola düşer.
 */
export async function enrollViaApi(page: Page, code: string): Promise<{ status: number; text: string }> {
  return page.evaluate(async (enrollCode) => {
    const dec = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
    const enc = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    const post = (p: string, b: unknown) => fetch(`/api/v1${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
    const o = (await (await post('/auth/register/options', { enrollCode })).json()) as { nonce: string; options: Record<string, any> } // eslint-disable-line @typescript-eslint/no-explicit-any
    const opt = o.options
    const cred = (await navigator.credentials.create({
      publicKey: {
        rp: opt.rp,
        user: { id: dec(opt.user.id), name: opt.user.name, displayName: opt.user.displayName },
        challenge: dec(opt.challenge),
        pubKeyCredParams: opt.pubKeyCredParams,
        authenticatorSelection: opt.authenticatorSelection,
        attestation: opt.attestation,
        timeout: opt.timeout,
      },
    })) as PublicKeyCredential
    const r = cred.response as AuthenticatorAttestationResponse
    const v = await post('/auth/register/verify', {
      nonce: o.nonce,
      attestation: { id: cred.id, rawId: enc(cred.rawId), type: 'public-key', response: { clientDataJSON: enc(r.clientDataJSON), attestationObject: enc(r.attestationObject), transports: r.getTransports() }, clientExtensionResults: {} },
    })
    return { status: v.status, text: await v.text() }
  }, code)
}

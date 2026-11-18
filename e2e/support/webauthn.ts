import type { BrowserContext, CDPSession, Page } from '@playwright/test'

// CDP sanal authenticator: CTAP2, dahili, resident key, kullanıcı doğrulamalı (UV), otomatik varlık simülasyonu.

export interface VirtualCredential {
  credentialId: string
  isResidentCredential: boolean
  rpId: string
  privateKey: string
  userHandle?: string
  signCount: number
  [k: string]: unknown
}

export interface Authenticator {
  cdp: CDPSession
  id: string
  credentials(): Promise<VirtualCredential[]>
  add(c: VirtualCredential): Promise<void>
}

/** Chrome ortam başına tek `internal` authenticator kabul eder; ikinci (ayrı) cihaz için `transport: 'usb'` verilir. */
export async function addAuthenticator(context: BrowserContext, page: Page, transport: 'internal' | 'usb' = 'internal'): Promise<Authenticator> {
  const cdp = await context.newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport, hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  })
  return {
    cdp,
    id: authenticatorId,
    credentials: async () => (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials as unknown as VirtualCredential[],
    add: async (c) => void (await cdp.send('WebAuthn.addCredential', { authenticatorId, credential: c as never })),
  }
}

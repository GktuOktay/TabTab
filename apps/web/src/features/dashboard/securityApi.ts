import { Credential, RegisterOptionsResponse, RegisterVerifyResponse, z } from '@tabtab/api-contract'
import { HttpClient } from '../../repo/http-client'
import { signWithPasskey } from '../../repo/http-modules'
import { webauthnCreate, webauthnError } from '../../repo/webauthn'
import { fail, succeed, type Result } from '../../repo/types'

// Ayarlar > Güvenlik için ince REST istemcisi (passkey listesi, ekleme, yeniden adlandırma, iptal). Sözleşme (zod) ister:
// ana pakete girmez, SecurityTab tembel yüklenir (zodConfig.ts). CSRF belirteci ana istemciyle sessionStorage üzerinden ortaktır.

export type CredentialItem = z.infer<typeof Credential>
export type DeviceType = CredentialItem['deviceType']
export const DEVICE_LABEL: Record<DeviceType, string> = { platform: 'Bu cihaz (dahili)', phone: 'Telefon', security_key: 'Güvenlik anahtarı', unknown: 'Bilinmiyor' }

export interface SecurityApi {
  list(): Promise<Result<CredentialItem[]>>
  /** Oturumlu CEO + mevcut passkey onayı (taze assertion) -> yeni passkey kaydı. Yeni passkey'in kimliğini döner. */
  add(label?: string): Promise<Result<{ id: string }>>
  rename(id: string, label: string): Promise<Result<CredentialItem>>
  /** Passkey onayıyla iptal. Son etkin passkey iptal edilemez (409 `last_credential`). */
  revoke(id: string): Promise<Result<void>>
}

const List = z.array(Credential)

export function createSecurityApi(client: HttpClient): SecurityApi {
  return {
    list: () => client.request('GET', '/credentials', { schema: List }),
    async add(label) {
      try {
        const s = await signWithPasskey(client, { subjectType: 'credential', subjectId: 'add' })
        if (!s.ok) return s
        const o = await client.request('POST', '/auth/register/options', { body: { assertion: s.data.assertion, nonce: s.data.nonce }, schema: RegisterOptionsResponse, secret: true, noRedirect: true })
        if (!o.ok) return o
        const attestation = await webauthnCreate(o.data.options)
        const v = await client.request('POST', '/auth/register/verify', { body: { nonce: o.data.nonce, attestation }, schema: RegisterVerifyResponse, secret: true, noRedirect: true })
        if (!v.ok) return v
        const name = label?.trim()
        // Passkey eklendi; ad verilemezse listede varsayılan adla görünür.
        if (name) await client.request('PATCH', `/credentials/${encodeURIComponent(v.data.credentialId)}`, { body: { label: name }, schema: Credential })
        return succeed({ id: v.data.credentialId })
      } catch (e) {
        return webauthnError(e)
      }
    },
    rename: (id, label) => client.request('PATCH', `/credentials/${encodeURIComponent(id)}`, { body: { label }, schema: Credential }),
    async revoke(id) {
      const s = await signWithPasskey(client, { subjectType: 'credential', subjectId: id })
      if (!s.ok) return s
      const r = await client.request('DELETE', `/credentials/${encodeURIComponent(id)}`, { body: { nonce: s.data.nonce, assertion: s.data.assertion }, secret: true })
      return r.ok ? succeed(undefined) : r
    },
  }
}

let shared: SecurityApi | undefined
export const securityApi = (): SecurityApi => (shared ??= createSecurityApi(new HttpClient({ baseUrl: import.meta.env.VITE_API_BASE })))

/* ---------- mock modu: bellek içi ---------- */

export function createMockSecurityApi(): SecurityApi {
  let items: CredentialItem[] = [{ id: 'mock-1', label: 'Passkey 1', createdAt: '2026-11-01T09:00:00.000Z', lastUsedAt: '2026-11-18T08:00:00.000Z', deviceType: 'platform' }]
  let n = 1
  return {
    list: () => Promise.resolve(succeed([...items])),
    add(label) {
      n += 1
      const id = `mock-${n}`
      items = [...items, { id, label: label?.trim() || `Passkey ${n}`, createdAt: new Date().toISOString(), lastUsedAt: null, deviceType: 'phone' }]
      return Promise.resolve(succeed({ id }))
    },
    rename(id, label) {
      const cur = items.find((c) => c.id === id)
      if (!cur) return Promise.resolve(fail('not_found', 'Passkey bulunamadı.', 404))
      const next = { ...cur, label }
      items = items.map((c) => (c.id === id ? next : c))
      return Promise.resolve(succeed(next))
    },
    revoke(id) {
      if (items.length <= 1) return Promise.resolve(fail('last_credential', 'Son passkey silinemez.', 409))
      items = items.filter((c) => c.id !== id)
      return Promise.resolve(succeed(undefined))
    },
  }
}

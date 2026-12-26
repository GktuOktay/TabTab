import { Credential, RecoveryKeyResponse, RecoveryKeyStatus, RegisterOptionsResponse, RegisterVerifyResponse, z } from '@tabtab/api-contract'
import { HttpClient } from '../../repo/http-client'
import { webauthnCreate, webauthnError } from '../../repo/webauthn'
import { fail, succeed, type Result } from '../../repo/types'

// Ayarlar > Güvenlik için ince REST istemcisi (parola değiştirme; isteğe bağlı passkey listesi, ekleme, yeniden adlandırma, iptal). Sözleşme (zod) ister:
// ana pakete girmez, SecurityTab tembel yüklenir (zodConfig.ts). CSRF belirteci ana istemciyle sessionStorage üzerinden ortaktır.

export type CredentialItem = z.infer<typeof Credential>
export type DeviceType = CredentialItem['deviceType']
export const DEVICE_LABEL: Record<DeviceType, string> = { platform: 'Bu cihaz (dahili)', phone: 'Telefon', security_key: 'Güvenlik anahtarı', unknown: 'Bilinmiyor' }

export type KeyStatus = z.infer<typeof RecoveryKeyStatus>

export interface SecurityApi {
  keyStatus(): Promise<Result<KeyStatus>>
  /** Mevcut parolayla kurtarma anahtarı oluşturur ya da yeniler; anahtar yalnız bu yanıtta gelir. */
  createKey(password: string): Promise<Result<z.infer<typeof RecoveryKeyResponse>>>
  list(): Promise<Result<CredentialItem[]>>
  /** Parolayı değiştirir (mevcut parola şart); diğer oturumlar düşer. */
  changePassword(currentPassword: string, newPassword: string): Promise<Result<void>>
  /** Oturumlu süper admin + parola yeniden doğrulaması -> yeni (isteğe bağlı) passkey kaydı. Yeni passkey'in kimliğini döner. */
  add(password: string, label?: string): Promise<Result<{ id: string }>>
  rename(id: string, label: string): Promise<Result<CredentialItem>>
  /** Oturumla iptal (passkey isteğe bağlı olduğundan sonuncusu da iptal edilebilir). */
  revoke(id: string): Promise<Result<void>>
}

const List = z.array(Credential)

export function createSecurityApi(client: HttpClient): SecurityApi {
  return {
    keyStatus: () => client.request('GET', '/auth/recovery-key', { schema: RecoveryKeyStatus }),
    async createKey(password) {
      // Yanlış parola 401 döner: girişe atılmamalı (noRedirect).
      const r = await client.request('POST', '/auth/recovery-key', { body: { password }, schema: RecoveryKeyResponse, secret: true, noRedirect: true })
      return !r.ok && r.code === 'unauthenticated' && r.status === 401 ? fail('unauthenticated', 'Mevcut parola hatalı.', 401) : r
    },
    list: () => client.request('GET', '/credentials', { schema: List }),
    async changePassword(currentPassword, newPassword) {
      // Yanlış mevcut parola 401 döner: oturum düşmüş sayılıp girişe atılmamalı (noRedirect).
      const r = await client.request('POST', '/auth/password', { body: { currentPassword, newPassword }, secret: true, noRedirect: true })
      if (!r.ok) return r.code === 'unauthenticated' && r.status === 401 ? fail('unauthenticated', 'Mevcut parola hatalı.', 401) : r
      return succeed(undefined)
    },
    async add(password, label) {
      try {
        const o = await client.request('POST', '/auth/register/options', { body: { password }, schema: RegisterOptionsResponse, secret: true, noRedirect: true })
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
      const r = await client.request('DELETE', `/credentials/${encodeURIComponent(id)}`, { body: {}, secret: true })
      return r.ok ? succeed(undefined) : r
    },
  }
}

let shared: SecurityApi | undefined
export const securityApi = (): SecurityApi => (shared ??= createSecurityApi(new HttpClient({ baseUrl: import.meta.env.VITE_API_BASE })))

/* ---------- mock modu: bellek içi ---------- */

export function createMockSecurityApi(): SecurityApi {
  let items: CredentialItem[] = []
  let n = 0
  let createdAt: string | undefined
  return {
    keyStatus: () => Promise.resolve(succeed(createdAt ? { exists: true, createdAt } : { exists: false })),
    createKey() {
      createdAt = new Date().toISOString()
      return Promise.resolve(succeed({ recoveryKey: 'örnek anahtar yalnız deneme için sekiz sözcük burada', createdAt }))
    },
    list: () => Promise.resolve(succeed([...items])),
    changePassword: (cur, next) => Promise.resolve(cur === next ? fail('validation_failed', 'Yeni parola eskisiyle aynı olamaz.', 422) : succeed(undefined)),
    add(_password, label) {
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
      items = items.filter((c) => c.id !== id)
      return Promise.resolve(succeed(undefined))
    },
  }
}

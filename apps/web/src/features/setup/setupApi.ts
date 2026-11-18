import { SetupBackup, SetupBackupTestResult, SetupEnvironment, SetupStatus, z } from '@tabtab/api-contract'
import { HttpClient } from '../../repo/http-client'
import { signWithPasskey } from '../../repo/http-modules'
import { webauthnCreate, webauthnError } from '../../repo/webauthn'
import { fail, succeed, type Result } from '../../repo/types'

// İlk kurulum sihirbazı için ince REST istemcisi. Yalnız http modunda anlamlıdır; mock modunda bellek içi sahte (`createMockSetupApi`)
// kullanılır. CSRF belirteci ana HttpRepo ile paylaşılır. Bu dosya zod/api-contract ister: ana pakete girmez (zodConfig.ts).

export type SetupStatusT = z.infer<typeof SetupStatus>
export type SetupStepT = SetupStatusT['steps'][number]
export type SetupStepId = SetupStepT['id']
export type SetupEnvironmentT = z.infer<typeof SetupEnvironment>
export type SetupBackupT = z.infer<typeof SetupBackup>
export type SetupBackupTestT = z.infer<typeof SetupBackupTestResult>
export type AgentWatchEvent = 'connected' | 'timeout' | 'error'

export interface SetupApi {
  status(): Promise<Result<SetupStatusT>>
  environment(): Promise<Result<SetupEnvironmentT>>
  backup(): Promise<Result<SetupBackupT>>
  testBackup(): Promise<Result<SetupBackupTestT>>
  complete(id: SetupStepId): Promise<Result<SetupStatusT>>
  skip(id: SetupStepId, reason?: string): Promise<Result<SetupStatusT>>
  saveData(id: SetupStepId, data: Record<string, string | number | boolean>): Promise<Result<SetupStatusT>>
  /** İkinci passkey (oturumlu CEO + mevcut passkey onayı). */
  addCredential(): Promise<Result<void>>
  /** Ajan token'ının ilk kullanımını bekler (SSE). Dönen işlev izlemeyi kapatır. */
  watchAgent(tokenId: string, onEvent: (e: AgentWatchEvent) => void): () => void
}

export function createSetupApi(client: HttpClient, baseUrl = '/api/v1'): SetupApi {
  const get = <T>(path: string, schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } }) => client.request('GET', path, { schema, noRedirect: true })
  return {
    status: () => get('/setup', SetupStatus),
    environment: () => get('/setup/environment', SetupEnvironment),
    backup: () => client.request('GET', '/setup/backup', { schema: SetupBackup }),
    testBackup: () => client.request('POST', '/setup/backup:test', { body: {}, schema: SetupBackupTestResult, secret: true }),
    complete: (id) => client.request('POST', `/setup/steps/${id}:complete`, { body: {}, schema: SetupStatus, secret: true, noRedirect: true }),
    skip: (id, reason) => client.request('POST', `/setup/steps/${id}:skip`, { body: reason ? { reason } : {}, schema: SetupStatus, secret: true }),
    saveData: (id, data) => client.request('PUT', `/setup/steps/${id}/data`, { body: { data }, schema: SetupStatus, secret: true }),
    async addCredential() {
      try {
        // Mevcut passkey ile onay (sign/options → assertion) → kayıt seçenekleri → yeni passkey → doğrulama (spec §20.4).
        const s = await signWithPasskey(client, { subjectType: 'credential' as never, subjectId: 'add' })
        if (!s.ok) return s
        const o = await client.request('POST', '/auth/register/options', { body: { assertion: s.data.assertion, nonce: s.data.nonce }, schema: { safeParse: (v: unknown) => ({ success: true as const, data: v as { nonce: string; options: Record<string, unknown> } }) }, secret: true, noRedirect: true })
        if (!o.ok) return o
        const attestation = await webauthnCreate(o.data.options)
        const v = await client.request('POST', '/auth/register/verify', { body: { nonce: o.data.nonce, attestation }, secret: true, noRedirect: true })
        return v.ok ? succeed(undefined) : v
      } catch (e) {
        return webauthnError(e)
      }
    },
    watchAgent(tokenId, onEvent) {
      if (typeof EventSource === 'undefined') {
        onEvent('error')
        return () => undefined
      }
      const es = new EventSource(`${baseUrl}/setup/agent-test?tokenId=${encodeURIComponent(tokenId)}`, { withCredentials: true })
      es.addEventListener('connected', () => {
        onEvent('connected')
        es.close()
      })
      es.addEventListener('timeout', () => {
        onEvent('timeout')
        es.close()
      })
      es.onerror = () => {
        onEvent('error')
        es.close()
      }
      return () => es.close()
    },
  }
}

let shared: SetupApi | undefined
/** Uygulama tekili (CSRF mağazası ana istemciyle ortak). */
export const setupApi = (): SetupApi => (shared ??= createSetupApi(new HttpClient({ baseUrl: import.meta.env.VITE_API_BASE })))

/* ---------- mock modu: bellek içi, gerçek sunucu yok ---------- */

const ORDER: Array<[SetupStepId, boolean, boolean]> = [
  ['ortam', true, false], ['passkey', true, false], ['yedek', true, false], ['proje', true, true], ['ajan', false, true], ['bildirim', false, true], ['aktarim', false, true], ['penpot', false, true], ['runner', false, true], ['bitti', false, false],
]

/** Demo/geliştirme (mock) kipi için sahte API: her şey doğrulanmış sayılır, adımlar bellekte ilerler. */
export function createMockSetupApi(): SetupApi {
  const state = new Map<SetupStepId, { status: 'pending' | 'done' | 'skipped'; data: Record<string, unknown> }>()
  const snapshot = (): SetupStatusT => {
    const steps: SetupStepT[] = ORDER.map(([id, required, skippable]) => ({ id, required, skippable, status: state.get(id)?.status ?? 'pending', verified: ['ortam', 'passkey', 'yedek', 'proje'].includes(id) ? true : null, data: state.get(id)?.data ?? {}, completedAt: null }))
    const doneCount = steps.filter((s) => s.status === 'done').length
    return { phase: 'ready', complete: steps.filter((s) => s.required).every((s) => s.status !== 'pending'), percent: Math.floor((doneCount * 100) / steps.length), nextStep: steps.find((s) => s.status === 'pending')?.id ?? null, steps, importers: { bookstack: true, plane: false }, runnerPresent: false, credentialCount: 1 }
  }
  const ok = <T,>(data: T): Promise<Result<T>> => Promise.resolve(succeed(data))
  return {
    status: () => ok(snapshot()),
    environment: () => ok({ ok: true, production: false, origin: 'http://localhost:5173', rpId: 'localhost', checks: [{ id: 'proxy', status: 'ok', code: 'ok' }, { id: 'tls', status: 'warn', code: 'origin_not_https' }, { id: 'rpid', status: 'ok', code: 'ok' }, { id: 'data', status: 'ok', code: 'ok' }, { id: 'backups', status: 'ok', code: 'ok' }, { id: 'anchors', status: 'ok', code: 'ok' }] }),
    backup: () => ok({ dirConfigured: true, dirWritable: true, recipientPresent: true, ageAvailable: true, jobsEnabled: true, backupCount: 0, lastBackup: null, ok: true }),
    testBackup: () => ok({ ok: true, bytes: 40960, ms: 120, code: 'ok' as const }),
    complete(id) {
      state.set(id, { status: 'done', data: state.get(id)?.data ?? {} })
      return ok(snapshot())
    },
    skip(id) {
      state.set(id, { status: 'skipped', data: state.get(id)?.data ?? {} })
      return ok(snapshot())
    },
    saveData(id, data) {
      const cur = state.get(id)
      state.set(id, { status: cur?.status ?? 'pending', data: { ...cur?.data, ...data } })
      return ok(snapshot())
    },
    addCredential: () => Promise.resolve(fail('mock', 'Mock kipinde passkey eklenemez.')),
    watchAgent(_id, onEvent) {
      const t = setTimeout(() => onEvent('connected'), 800)
      return () => clearTimeout(t)
    },
  }
}

import { ClaudeConnectResult, SetupBackup, SetupBackupTestResult, SetupEnvironment, SetupStatus, z } from '@tabtab/api-contract'
import { HttpClient } from '../../repo/http-client'
import { succeed, type Result } from '../../repo/types'

// İlk kurulum sihirbazı için ince REST istemcisi (admin adımı `repo.auth.setupAdmin` ile yapılır). Yalnız http modunda anlamlıdır; mock modunda bellek içi sahte (`createMockSetupApi`)
// kullanılır. CSRF belirteci ana HttpRepo ile paylaşılır. Bu dosya zod/api-contract ister: ana pakete girmez (zodConfig.ts).

export type SetupStatusT = z.infer<typeof SetupStatus>
export type SetupStepT = SetupStatusT['steps'][number]
export type SetupStepId = SetupStepT['id']
export type SetupEnvironmentT = z.infer<typeof SetupEnvironment>
export type SetupBackupT = z.infer<typeof SetupBackup>
export type SetupBackupTestT = z.infer<typeof SetupBackupTestResult>
export type ClaudeConnectT = z.infer<typeof ClaudeConnectResult>
export interface ClaudeConnectOptions { role?: 'claude-code' | 'agency-gate'; scopes?: string[]; projects?: string[] | '*'; ttlDays?: number }
export type AgentWatchEvent = 'connected' | 'timeout' | 'error'

export interface SetupApi {
  status(): Promise<Result<SetupStatusT>>
  environment(): Promise<Result<SetupEnvironmentT>>
  backup(): Promise<Result<SetupBackupT>>
  testBackup(): Promise<Result<SetupBackupTestT>>
  complete(id: SetupStepId): Promise<Result<SetupStatusT>>
  skip(id: SetupStepId, reason?: string): Promise<Result<SetupStatusT>>
  saveData(id: SetupStepId, data: Record<string, string | number | boolean>): Promise<Result<SetupStatusT>>
  /** Tek tık: ajan + token üretir; düz token dönmez, yalnız tek kullanımlık kodlu kurulum komutu (10 dk). */
  claudeConnect(opts?: ClaudeConnectOptions): Promise<Result<ClaudeConnectT>>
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
    claudeConnect: (opts) => client.request('POST', '/setup/claude-connect', { body: opts ?? {}, schema: ClaudeConnectResult, secret: true }),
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
  ['admin', true, false], ['ortam', false, true], ['yedek', false, true], ['proje', false, true], ['ajan', false, true], ['bildirim', false, true], ['aktarim', false, true], ['penpot', false, true], ['runner', false, true], ['bitti', false, false],
]

/** Demo/geliştirme (mock) kipi için sahte API: her şey doğrulanmış sayılır, adımlar bellekte ilerler. */
export function createMockSetupApi(): SetupApi {
  const state = new Map<SetupStepId, { status: 'pending' | 'done' | 'skipped'; data: Record<string, unknown> }>()
  const snapshot = (): SetupStatusT => {
    const steps: SetupStepT[] = ORDER.map(([id, required, skippable]) => ({ id, required, skippable, status: state.get(id)?.status ?? 'pending', verified: ['admin', 'ortam', 'yedek', 'proje'].includes(id) ? true : null, data: state.get(id)?.data ?? {}, completedAt: null }))
    const doneCount = steps.filter((s) => s.status === 'done').length
    return { phase: 'ready' as const, complete: steps.filter((s) => s.required).every((s) => s.status !== 'pending'), percent: Math.floor((doneCount * 100) / steps.length), nextStep: steps.find((s) => s.status === 'pending')?.id ?? null, steps, importers: { bookstack: true, plane: false }, runnerPresent: false, credentialCount: 1 }
  }
  const ok = <T,>(data: T): Promise<Result<T>> => Promise.resolve(succeed(data))
  return {
    status: () => ok(snapshot()),
    environment: () => ok({ ok: true, production: false, origin: 'http://localhost:5173', rpId: 'localhost', checks: [{ id: 'proxy', status: 'ok', code: 'ok' }, { id: 'tls', status: 'warn', code: 'origin_not_https' }, { id: 'rpid', status: 'ok', code: 'ok' }, { id: 'data', status: 'ok', code: 'ok' }, { id: 'backups', status: 'ok', code: 'ok' }, { id: 'anchors', status: 'ok', code: 'ok' }] }),
    backup: () => ok({ dirConfigured: true, dirWritable: true, recipientPresent: true, ageAvailable: true, jobsEnabled: true, backupCount: 0, lastBackup: null, lastKind: null, lastFull: null, fullCount: 0, missingFiles: null, problem: null, totalBytes: 0, ok: true }),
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
    claudeConnect: () => ok({ agentId: 'claude-code', tokenId: '01J9Z3K8M6Q4W2T7V5X1B0C8DE', command: "curl -fsSL 'http://localhost:7300/api/v1/setup/claude-install?code=demo-demo-demo-demo-demo-demo' | sh", expiresAt: new Date(Date.now() + 600_000).toISOString() }),
    watchAgent(_id, onEvent) {
      const t = setTimeout(() => onEvent('connected'), 800)
      return () => clearTimeout(t)
    },
  }
}

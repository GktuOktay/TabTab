import type { Project } from '@tabtab/domain'
import type { ProjectInput } from '../mocks/store'

/** Her Repo yöntemi bu zarfı döner (spec-0001 §12.1). Mock'taki `false/null` dönüşleri `ok:false`'a eşlenir. */
export type Result<T> = { ok: true; data: T } | { ok: false; code: string; reason: string; status: number }

export const fail = (code: string, reason: string, status = 0): Result<never> => ({ ok: false, code, reason, status })
export const succeed = <T,>(data: T): Result<T> => ({ ok: true, data })

export type Session = { kind: 'ceo'; customerView: boolean } | { kind: 'agent'; agentId: string }

export interface AuthRepo {
  /** Oturum var mı (HttpRepo: GET /me; 401 -> `unauthenticated`). */
  me(): Promise<Result<Session>>
  /** Passkey ile giriş (options -> WebAuthn -> verify). */
  login(): Promise<Result<void>>
  /** İlk kurulum: kayıt kodu + passkey kaydı; oturum açar. */
  enroll(enrollCode: string): Promise<Result<void>>
  /** Kurtarma: kurtarma kodu + yeni passkey; oturum açmaz (§20.4). */
  recover(recoveryCode: string): Promise<Result<void>>
  logout(): Promise<Result<void>>
}

export interface ProjectsRepo {
  list(): Promise<Result<Project[]>>
  get(id: string): Promise<Result<Project>>
  create(input: ProjectInput): Promise<Result<Project>>
  update(id: string, patch: Partial<ProjectInput>): Promise<Result<Project>>
}

/**
 * Veri kaynağı arayüzü. T-27 yalnız `auth` ve `projects` modüllerini taşır;
 * kalan modüller (issues, cycles, questions, specs, approvals, ...) T-28'de eklenir.
 */
export interface Repo {
  auth: AuthRepo
  projects: ProjectsRepo
}

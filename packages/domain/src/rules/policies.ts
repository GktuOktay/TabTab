/**
 * Onay politikası (WP-14, F-111; ADR-0008). Saf: I/O yok. Hangi eylem türünün hangi onay kipini istediğini söyler:
 *   session = CEO oturum onayı (varsayılan), webauthn = isteğe bağlı ek sıkılık (passkey assertion şart), auto = onay gerekmez.
 * Politikayı yalnız CEO değiştirir; ajan yalnız okur. Bazı türlerin ALT SINIRI (floor) vardır: `session`'ın altına inemez
 * (ajan asla imzalayamaz/onaylayamaz: yetki matrisi ayrıca korur). `webauthn` hiçbir yerde zorunlu değildir.
 */
import { deny, ok, type Result } from '../result.js'

export const POLICY_KINDS = ['git_push', 'git_merge', 'git_tag', 'deploy', 'spec_sign', 'external_message', 'money', 'permanent_delete', 'dependency_add', 'prod_config_change', 'agent_project_create'] as const
export type PolicyKind = (typeof POLICY_KINDS)[number]

/** Sıkıdan gevşeğe: webauthn (isteğe bağlı) > session > auto. */
export const POLICY_MODES = ['webauthn', 'session', 'auto'] as const
export type PolicyMode = (typeof POLICY_MODES)[number]

const STRICTNESS: Record<PolicyMode, number> = { auto: 0, session: 1, webauthn: 2 }
export const strictness = (m: PolicyMode): number => STRICTNESS[m]

/** Değiştirilemez alt sınır: politika bu kipten gevşek olamaz. `spec_sign`, `money`, `permanent_delete` en az oturum onayı ister. */
export const POLICY_FLOOR: Readonly<Record<PolicyKind, PolicyMode>> = {
  git_push: 'session',
  git_merge: 'session',
  git_tag: 'auto',
  deploy: 'session',
  spec_sign: 'session',
  external_message: 'auto',
  money: 'session',
  permanent_delete: 'session',
  dependency_add: 'auto',
  prod_config_change: 'session',
  // spec-0011: ajan doğrudan proje açma kill switch'i; yalnız genel, her kip serbest.
  agent_project_create: 'auto',
}

/** Kurulumdaki varsayılan: oturum onayı (ADR-0008); passkey isteğe bağlı olarak `webauthn` kipiyle eklenir. */
export const POLICY_DEFAULT: Readonly<Record<PolicyKind, PolicyMode>> = {
  git_push: 'session',
  git_merge: 'session',
  git_tag: 'session',
  deploy: 'session',
  spec_sign: 'session',
  external_message: 'session',
  money: 'session',
  permanent_delete: 'session',
  dependency_add: 'session',
  prod_config_change: 'session',
  agent_project_create: 'auto',
}

/** Alt sınırı en sıkı kip olan (hiç değiştirilemeyen) tür; `webauthn` isteğe bağlı olduğundan artık yok. */
export const isImmutable = (k: PolicyKind): boolean => POLICY_FLOOR[k] === 'webauthn'

export const isPolicyKind = (v: string): v is PolicyKind => (POLICY_KINDS as readonly string[]).includes(v)

/** Onay türü + git eylemi → politika türü (onay açılırken değerlendirilir). */
export function policyKindFor(approvalType: 'push' | 'deploy' | 'silme' | 'imza', gitKind?: 'push' | 'merge' | 'tag' | 'deploy'): PolicyKind {
  if (approvalType === 'imza') return 'spec_sign'
  if (approvalType === 'silme') return 'permanent_delete'
  if (gitKind === 'merge') return 'git_merge'
  if (gitKind === 'tag') return 'git_tag'
  if (gitKind === 'push' || approvalType === 'push') return 'git_push'
  return 'deploy'
}

/** Politika değişikliği alt sınırın altına inemez. `below_floor` alanı API'de 422 olur. */
export function checkPolicyChange(kind: PolicyKind, mode: PolicyMode): Result {
  if (strictness(mode) < strictness(POLICY_FLOOR[kind])) return deny('validation_failed', `${kind} için en gevşek kip "${POLICY_FLOOR[kind]}"; değiştirilemez.`, { fields: [{ path: 'mode', code: 'below_floor' }] })
  return ok()
}

export interface PolicyRows {
  /** Genel (tüm projeler) ayar. */
  global?: PolicyMode | undefined
  /** Proje geçersiz kılması. */
  project?: PolicyMode | undefined
}

/**
 * Etkin kip: proje geçersiz kılması > genel > varsayılan. Alt sınır son söz: depoda bozuk/eski bir satır olsa da etkin kip
 * alt sınırdan gevşek çıkmaz (savunma derinliği).
 */
export function effectiveMode(kind: PolicyKind, rows: PolicyRows = {}): { mode: PolicyMode; source: 'default' | 'global' | 'project' } {
  const picked = rows.project !== undefined ? { mode: rows.project, source: 'project' as const } : rows.global !== undefined ? { mode: rows.global, source: 'global' as const } : { mode: POLICY_DEFAULT[kind], source: 'default' as const }
  return strictness(picked.mode) < strictness(POLICY_FLOOR[kind]) ? { mode: POLICY_FLOOR[kind], source: 'default' } : picked
}

import { AGENCY_GATE_AGENT_ID, type Scope } from '@tabtab/domain'
import type { AgentToken } from '../../repo'
import { t, type CopyKey } from './copy'

/** Token kapsamları (§9.2 `Scope`); `read` her token'da varsayılan seçili. */
export const SCOPES: Array<{ value: Scope; label: string }> = [
  { value: 'read', label: 'Okuma' },
  { value: 'write:issues', label: 'İş yazma' },
  { value: 'write:questions', label: 'Soru yazma' },
  { value: 'write:specs', label: 'Spec yazma' },
  { value: 'write:comments', label: 'Yorum yazma' },
  { value: 'write:docs', label: 'Belge/diyagram yazma' },
  { value: 'write:approvals', label: 'Onay isteme' },
  { value: 'write:projects', label: t('agents.token.scope.projects.label') },
  { value: 'gate:spec-critic', label: 'Kapı: spec-critic' },
  { value: 'gate:appsec', label: 'Kapı: appsec' },
  { value: 'gate:architecture-board', label: 'Kapı: architecture-board' },
]
/** Sunucu seçenekleri (`TOKEN_MAX_TTL_DAYS` = 365): 7 ... 365 gün; Ayarlar'da kısa olan varsayılan, kurulum sihirbazında 1 yıl. */
export const TTL_OPTIONS = [7, 30, 90, 180, 365] as const
export const TTL_DEFAULT = 7
export const TTL_MAX = 365
/** Kurulum sihirbazının tek tıkla token'ı: 1 yıl, tüm projeler. */
export const TTL_WIZARD = 365
export const AGENT_ID = /^[a-z][a-z0-9-]{1,39}$/

export const tokenState = (t: AgentToken, now = Date.now()): { label: string; tone: 'done' | 'err' | 'warn' | 'def' } => {
  if (t.revokedAt) return { label: 'İptal edildi', tone: 'err' }
  if (new Date(t.expiresAt).getTime() <= now) return { label: 'Süresi doldu', tone: 'def' }
  if (t.pausedAt) return { label: 'Duraklatıldı', tone: 'warn' }
  return { label: 'Etkin', tone: 'done' }
}

/**
 * spec-0040 §4.2 "eski kapı tokenı": kimlik `agency-gate` değil, `gate:*` kapsamı var, iptal edilmemiş ve bitmemiş.
 * Sunucu geçerli kapsamları döner: kapı yetkisi düşen token `gate:*` taşımaz, ayrıca yaş hesabı gerekmez.
 */
export const isLegacyGateToken = (agentId: string, t: AgentToken, now = Date.now()): boolean =>
  agentId !== AGENCY_GATE_AGENT_ID && !t.revokedAt && new Date(t.expiresAt).getTime() > now && t.scopes.some((s) => s.startsWith('gate:'))

/** Panoya kopyalar; yoksa (izin/protokol) kullanıcıya elle seçmesini söyler. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}


/** 422 yanıtı -> alan hatası: yalnız "Proje açma" işaretliyken ve sunucu `scopes` / `ttlDays` yolunu işaretlediyse; ham sunucu metni gösterilmez. */
export function tokenFieldError(r: { status: number; fields?: string[] }, scopes: Scope[]): { field: 'scopes' | 'ttlDays'; key: CopyKey } | null {
  if (r.status !== 422 || !scopes.includes('write:projects')) return null
  if (r.fields?.includes('scopes')) return { field: 'scopes', key: 'agents.token.scope.projects.error.allProjects' }
  if (r.fields?.includes('ttlDays')) return { field: 'ttlDays', key: 'agents.token.scope.projects.error.ttl' }
  return null
}

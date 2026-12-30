
export const CLAUDE_AGENT_ID = 'claude-code'

export type ConnectRole = 'claude-code' | 'agency-gate'
export const AGENCY_GATE_TTL_DAYS = 90
export const AGENCY_GATE_WARN_DAYS = 14

/** Token satırı: kalan gün ve uyarı (≤ 14 gün kala; 15'te yok). */
export function agencyGateExpiry(expiresAt: string, now: number = Date.now()): { daysLeft: number; warn: boolean; expired: boolean } {
  const daysLeft = Math.ceil((Date.parse(expiresAt) - now) / 86_400_000)
  return { daysLeft, warn: daysLeft <= AGENCY_GATE_WARN_DAYS, expired: daysLeft < 0 }
}

/** Bağlantı hatası metni: yalnız bilinen kodlar eşlenir; sunucunun ham gerekçesi hiç gösterilmez. */
export function connectErrorText(code: string): string {
  if (code === 'insecure_origin') return 'Adres güvenli değil. https ya da localhost kullanın.'
  if (code === 'forbidden') return 'Yetkiniz yok.'
  if (code === 'unauthorized') return 'Oturumunuz kapalı. Giriş yapıp yeniden deneyin.'
  return 'Bağlantı kurulamadı. Yeniden deneyin.'
}

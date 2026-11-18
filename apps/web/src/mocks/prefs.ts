import type { NotifLevel, NotifPrefs, NotifRow } from '@tabtab/domain'

/** Bildirim ayar matrisi: olay, kanal, uygulama içi / masaüstü / ses, önem (bilesenler.html §02). */
export const NOTIF_EVENTS = [
  ['Yeni soru', 'Soru', true, true, true, 'Normal'],
  ['Spec imza isteği', 'Onay', true, true, true, 'Acil'],
  ['Push / deploy izni', 'Onay', true, true, true, 'Acil'],
  ['Ajan takıldı', 'Bildirim', true, true, true, 'Acil'],
  ['CI düştü', 'Bildirim', true, true, false, 'Normal'],
  ['QA / kapı geçti', 'Bildirim', true, false, false, 'Normal'],
  ['Teslim yapıldı', 'Bildirim', true, true, false, 'Normal'],
  ['Ajan sizden bahsetti', 'Bildirim', true, true, false, 'Normal'],
  ['Ajan etkinliği', 'Bildirim', true, false, false, 'Sessiz'],
] as const satisfies ReadonlyArray<readonly [string, 'Soru' | 'Onay' | 'Bildirim', boolean, boolean, boolean, NotifLevel]>

export type NotifEvent = (typeof NOTIF_EVENTS)[number][0]

export const PREFS_KEY = 'tabtab-bildirim-ayar'

export function defaultPrefs(): NotifPrefs {
  return {
    matrix: Object.fromEntries(NOTIF_EVENTS.map((e) => [e[0], [e[2], e[3], e[4], e[5]] as NotifRow])),
    quiet: true,
    from: '23:00',
    to: '08:00',
    group: true,
    digest: true,
  }
}

/** Tarayıcıda saklanan ayarı okur; yoksa ya da bozuksa varsayılan. */
export function loadPrefs(): NotifPrefs {
  const def = defaultPrefs()
  try {
    const raw = localStorage.getItem(PREFS_KEY)
    if (!raw) return def
    const saved = JSON.parse(raw) as Partial<NotifPrefs>
    return { ...def, ...saved, matrix: { ...def.matrix, ...saved.matrix } }
  } catch {
    return def
  }
}

export function savePrefs(p: NotifPrefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p))
  } catch {
    /* depolama kapalı: ayar yalnız bu oturumda geçerli */
  }
}

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}

/** Şu an sessiz saat içinde mi? Başlangıç > bitiş ise gece yarısını aşar (23:00-08:00). */
export function isQuietNow(p: Pick<NotifPrefs, 'quiet' | 'from' | 'to'>, now: Date = new Date()): boolean {
  if (!p.quiet) return false
  const t = now.getHours() * 60 + now.getMinutes()
  const a = minutes(p.from)
  const b = minutes(p.to)
  if (a === b) return false
  return a < b ? t >= a && t < b : t >= a || t < b
}

/**
 * Bir olay için uygulama içi flag çıkar mı?
 * - uygulama içi kanal kapalıysa ya da önem "Sessiz" ise çıkmaz;
 * - sessiz saatte yalnız "Acil" olanlar gelir.
 * `urgent`: flag acil (kendiliğinden kapanmaz) olarak gösterilmeli mi.
 */
export function flagDecision(p: NotifPrefs, event: string, now: Date = new Date()): { show: boolean; urgent: boolean } {
  const row = p.matrix[event]
  if (!row) return { show: true, urgent: false }
  const [inApp, , , level] = row
  if (!inApp || level === 'Sessiz') return { show: false, urgent: false }
  if (level !== 'Acil' && isQuietNow(p, now)) return { show: false, urgent: false }
  return { show: true, urgent: level === 'Acil' }
}

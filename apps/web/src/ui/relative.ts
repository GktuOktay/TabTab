const rtf = new Intl.RelativeTimeFormat('tr', { numeric: 'auto' })

/** "2 saat önce", "dün", "3 gün sonra". Saat içermeyen tarihlerde (YYYY-MM-DD) gün farkı verir. */
export function relativeLabel(iso: string, now: Date = new Date()): string {
  const t = new Date(iso).getTime()
  const sec = Math.round((t - now.getTime()) / 1000)
  const abs = Math.abs(sec)
  if (abs < 45) return 'az önce'
  const unit: Array<[Intl.RelativeTimeFormatUnit, number]> = [
    ['minute', 60],
    ['hour', 3600],
    ['day', 86_400],
    ['week', 7 * 86_400],
    ['month', 30 * 86_400],
    ['year', 365 * 86_400],
  ]
  let best: [Intl.RelativeTimeFormatUnit, number] = unit[0]
  for (const u of unit) if (abs >= u[1]) best = u
  return rtf.format(Math.round(sec / best[1]), best[0])
}


const dayShort = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short' })
const dayYear = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' })
const dayLong = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' })

/** Tek tarih biçimleyici: YYYY-MM-DD → "3 Ara" (kısa), "3 Ara 2026" (yıllı), "3 Aralık 2026" (tam). Geçersizse "-". */
export function formatDay(day: string, style: 'short' | 'year' | 'long' = 'year'): string {
  const d = new Date(`${day.slice(0, 10)}T00:00:00`)
  if (Number.isNaN(d.getTime())) return '-'
  return (style === 'short' ? dayShort : style === 'long' ? dayLong : dayYear).format(d)
}

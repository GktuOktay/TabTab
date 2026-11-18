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


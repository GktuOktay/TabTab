const DAY = 86_400_000
const FMT = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short' })

/** Son `days` günün (bugün dahil, eskiden yeniye) kayıt sayısı: tarih dizilerinden küçük eğilim çizgisi için. */
export function dailyCounts(dates: string[], days: number, now = Date.now()): { values: number[]; labels: string[] } {
  const end = new Date(now)
  end.setHours(0, 0, 0, 0)
  const start = end.getTime() - (days - 1) * DAY
  const values = Array.from({ length: days }, () => 0)
  for (const d of dates) {
    const t = new Date(d)
    if (Number.isNaN(t.getTime())) continue
    t.setHours(0, 0, 0, 0)
    const i = Math.round((t.getTime() - start) / DAY)
    if (i >= 0 && i < days) values[i]! += 1
  }
  return { values, labels: values.map((_, i) => FMT.format(new Date(start + i * DAY))) }
}

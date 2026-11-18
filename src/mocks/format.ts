const dateFmt = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long' })
const dateYearFmt = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' })
const timeFmt = new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit', hour12: false })

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()

/** "Bugün", "Dün" ya da "12 Kasım". */
export function dayLabel(iso: string, now: Date = new Date()): string {
  const diff = Math.round((startOfDay(now) - startOfDay(new Date(iso))) / 86_400_000)
  if (diff <= 0) return 'Bugün'
  if (diff === 1) return 'Dün'
  return dateFmt.format(new Date(iso))
}

/** "22:10" */
export function timeOfDay(iso: string): string {
  return timeFmt.format(new Date(iso))
}

/** "18 Kasım 2026" */
export function fullDate(iso: string): string {
  return dateYearFmt.format(new Date(iso))
}

/** "3 dk önce", "2 sa önce", "4 gün önce". */
export function relativeTime(iso: string, now: Date = new Date()): string {
  const min = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 60_000))
  if (min < 1) return 'az önce'
  if (min < 60) return `${min} dk önce`
  if (min < 60 * 24) return `${Math.floor(min / 60)} sa önce`
  return `${Math.floor(min / (60 * 24))} gün önce`
}

/** Anahtardan sayı: "S-14" -> 14. */
export function keyNumber(key: string): number {
  const m = /(\d+)$/.exec(key)
  return m ? Number(m[1]) : 0
}

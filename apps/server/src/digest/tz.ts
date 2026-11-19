// Saat dilimi ve ISO hafta yardımcıları (Intl tabanlı; bağımlılık yok). Haftalık özet haftayı yerel saat diliminde (varsayılan
// Europe/Istanbul) pazartesi 00:00 - sonraki pazartesi 00:00 olarak alır; sınırlar UTC anına çevrilir.

export const DEFAULT_TZ = 'Europe/Istanbul'

export interface Zoned {
  y: number
  m: number
  d: number
  h: number
  mi: number
  s: number
  /** 0 = pazar. */
  wd: number
}

const fmtCache = new Map<string, Intl.DateTimeFormat>()
function fmt(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short' })
    fmtCache.set(tz, f)
  }
  return f
}

const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

/** `date` anının `tz` duvar saati bileşenleri. */
export function zonedParts(date: Date, tz: string): Zoned {
  const o: Record<string, string> = {}
  for (const p of fmt(tz).formatToParts(date)) o[p.type] = p.value
  return { y: Number(o.year), m: Number(o.month), d: Number(o.day), h: Number(o.hour), mi: Number(o.minute), s: Number(o.second), wd: WD[o.weekday!] ?? 0 }
}

/** `tz` duvar saatinin UTC karşılığı (DST geçişinde ikinci yineleme ile düzeltilir). */
export function zonedToUtc(y: number, m: number, d: number, h: number, mi: number, tz: string): Date {
  const naive = Date.UTC(y, m - 1, d, h, mi)
  const offsetAt = (t: number): number => {
    const z = zonedParts(new Date(t), tz)
    return Date.UTC(z.y, z.m - 1, z.d, z.h, z.mi, z.s) - Math.floor(t / 1000) * 1000
  }
  let t = naive - offsetAt(naive)
  t = naive - offsetAt(t)
  return new Date(t)
}

export const isValidTz = (tz: string): boolean => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

const dayNum = (y: number, m: number, d: number): number => Math.floor(Date.UTC(y, m - 1, d) / 86_400_000)
const fromDayNum = (n: number): { y: number; m: number; d: number } => {
  const dt = new Date(n * 86_400_000)
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() }
}
const isoWeekday = (n: number): number => ((new Date(n * 86_400_000).getUTCDay() + 6) % 7) + 1 // 1 = pazartesi

export interface IsoWeek {
  year: number
  week: number
}

/** Takvim gününün ISO haftası (yıl, hafta). */
export function isoWeekOfDay(y: number, m: number, d: number): IsoWeek {
  const n = dayNum(y, m, d)
  const thursday = n - isoWeekday(n) + 4
  const ty = fromDayNum(thursday).y
  const jan1 = dayNum(ty, 1, 1)
  return { year: ty, week: Math.floor((thursday - jan1) / 7) + 1 }
}

export const weekKeyOf = (w: IsoWeek): string => `${w.year}-W${String(w.week).padStart(2, '0')}`

export function parseWeekKey(key: string): IsoWeek | null {
  const m = /^(\d{4})-W(\d{2})$/.exec(key)
  if (!m) return null
  const w: IsoWeek = { year: Number(m[1]), week: Number(m[2]) }
  // 53. hafta yalnız 53 haftalık yıllarda vardır.
  const mon = mondayOf(w)
  const back = isoWeekOfDay(mon.y, mon.m, mon.d)
  return back.year === w.year && back.week === w.week ? w : null
}

/** ISO haftanın pazartesi günü (takvim). */
export function mondayOf(w: IsoWeek): { y: number; m: number; d: number } {
  const jan4 = dayNum(w.year, 1, 4)
  const week1Monday = jan4 - isoWeekday(jan4) + 1
  return fromDayNum(week1Monday + (w.week - 1) * 7)
}

export interface WeekWindow {
  key: string
  /** Pazartesi 00:00 (yerel) = UTC an, dahil. */
  from: Date
  /** Sonraki pazartesi 00:00 (yerel), hariç. */
  to: Date
  /** Yerel takvim günleri `YYYY-MM-DD`: bu hafta pazartesi ve pazar. */
  fromDay: string
  toDay: string
}

const ymd = (c: { y: number; m: number; d: number }): string => `${c.y}-${String(c.m).padStart(2, '0')}-${String(c.d).padStart(2, '0')}`

export function weekWindow(w: IsoWeek, tz: string): WeekWindow {
  const mon = mondayOf(w)
  const next = fromDayNum(dayNum(mon.y, mon.m, mon.d) + 7)
  const sun = fromDayNum(dayNum(mon.y, mon.m, mon.d) + 6)
  return { key: weekKeyOf(w), from: zonedToUtc(mon.y, mon.m, mon.d, 0, 0, tz), to: zonedToUtc(next.y, next.m, next.d, 0, 0, tz), fromDay: ymd(mon), toDay: ymd(sun) }
}

/** `now` anını içeren ISO hafta (yerel saat diliminde). */
export function weekOf(now: Date, tz: string): IsoWeek {
  const z = zonedParts(now, tz)
  return isoWeekOfDay(z.y, z.m, z.d)
}

export const previousWeek = (w: IsoWeek): IsoWeek => {
  const mon = mondayOf(w)
  const prev = fromDayNum(dayNum(mon.y, mon.m, mon.d) - 7)
  return isoWeekOfDay(prev.y, prev.m, prev.d)
}

/** Takvim gününe gün ekler (`YYYY-MM-DD`). */
export const addDays = (day: string, n: number): string => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  return ymd(fromDayNum(dayNum(y, m, d) + n))
}

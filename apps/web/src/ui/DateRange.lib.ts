import type { DateRangeValue } from './DateRange'

const pad = (n: number) => String(n).padStart(2, '0')
/** Yerel gün → `YYYY-MM-DD`. */
export const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

export function presetRange(days: number, today: Date = new Date()): DateRangeValue {
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days - 1))
  return { from: isoDay(start), to: isoDay(today) }
}

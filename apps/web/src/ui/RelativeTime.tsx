import { relativeLabel } from './relative'

const full = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
const fullDay = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' })

export interface RelativeTimeProps {
  /** ISO zamanı ya da YYYY-MM-DD. */
  value: string
  /** Testler için sabit "şimdi". */
  now?: Date
  className?: string
}

/** Göreli zaman ("2 saat önce"); üzerine gelince tam tarih. `<time>` öğesidir. */
export function RelativeTime({ value, now, className }: RelativeTimeProps) {
  const d = new Date(value)
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value)
  return (
    <time className={className} dateTime={value} title={Number.isNaN(d.getTime()) ? undefined : (dateOnly ? fullDay : full).format(d)}>
      {Number.isNaN(d.getTime()) ? '—' : relativeLabel(value, now)}
    </time>
  )
}

import { useState } from 'react'
import { cx } from '../cx'
import { ChartEmpty } from './ChartTip'
import type { ChartSegment } from './StackedBar'
import { toneClass } from './tone'

export interface MiniDonutProps {
  segments: ChartSegment[]
  label: string
  size?: number
  stroke?: number
  /** Ortadaki küçük açıklama (varsayılan "toplam"). */
  caption?: string
  legend?: boolean
  empty?: string
  className?: string
}

/** Küçük halka grafik: dilim üzerine gelince ortada o dilimin değeri görünür. */
export function MiniDonut({ segments, label, size = 72, stroke = 10, caption = 'toplam', legend = false, empty = 'Henüz kayıt yok.', className }: MiniDonutProps) {
  const [hot, setHot] = useState<number | null>(null)
  const segs = segments.filter((s) => s.value > 0)
  const total = segs.reduce((a, s) => a + s.value, 0)
  if (total === 0) return <ChartEmpty>{empty}</ChartEmpty>
  const r = (size - stroke) / 2
  const c = size / 2
  const gap = segs.length > 1 ? 1.2 : 0
  const summary = `${label}: ${segs.map((s) => `${s.label} ${s.value}`).join(', ')} (toplam ${total})`
  const cur = hot === null ? null : segs[hot]!
  return (
    <div className={cx('cht cht-donut', className)}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={summary} onPointerLeave={() => setHot(null)}>
        <circle className="cht-track" cx={c} cy={c} r={r} fill="none" strokeWidth={stroke} />
        <g transform={`rotate(-90 ${c} ${c})`}>
          {segs.map((s, i) => {
            const pct = (s.value / total) * 100
            const len = Math.max(0.5, pct - gap)
            const off = -(segs.slice(0, i).reduce((a, x) => a + x.value, 0) / total) * 100
            return <circle key={s.label} className={cx('cht-arc', toneClass(s.tone ?? 'brand'), hot === i && 'on')} cx={c} cy={c} r={r} fill="none" strokeWidth={stroke} pathLength={100} strokeDasharray={`${len} ${100 - len}`} strokeDashoffset={off} onPointerEnter={() => setHot(i)} />
          })}
        </g>
        <text className="cht-ring-t" x={c} y={c - 3} textAnchor="middle" dominantBaseline="central" fontSize={Math.round(size * 0.24)}>{cur ? cur.value : total}</text>
        <text className="cht-cap" x={c} y={c + size * 0.17} textAnchor="middle" dominantBaseline="central" fontSize={Math.max(8, Math.round(size * 0.13))}>{cur ? (cur.label.length > 10 ? `${cur.label.slice(0, 9)}…` : cur.label) : caption}</text>
      </svg>
      {legend && (
        <ul className="cht-legend col">
          {segs.map((s) => (
            <li key={s.label}>
              <span className={cx('cht-key', toneClass(s.tone ?? 'brand'))} aria-hidden="true" />
              {s.label} <b className="tnum">{s.value}</b>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

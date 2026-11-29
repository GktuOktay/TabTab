import { useState, type KeyboardEvent } from 'react'
import { cx } from '../cx'
import { ChartEmpty, ChartTip } from './ChartTip'
import { fmtNum, toneClass, useFraction, type ChartTone } from './tone'

export interface LineSeries {
  name: string
  values: Array<number | null>
  tone?: ChartTone
  dashed?: boolean
}

export interface LineChartProps {
  series: LineSeries[]
  /** X ekseni etiketleri (values ile aynı uzunlukta). */
  labels: string[]
  label: string
  width?: number
  height?: number
  className?: string
}

const M = { l: 28, r: 8, t: 8, b: 20 }

/** Çok serili çizgi grafik. Üzerine gelince ya da ok tuşlarıyla gün gün değerler ipucunda görünür. */
export function LineChart({ series, labels, label, width = 360, height = 150, className }: LineChartProps) {
  const { frac, setFrac, onMove } = useFraction()
  const [kb, setKb] = useState<number | null>(null)
  const n = labels.length
  const vals = series.flatMap((s) => s.values).filter((v): v is number => v !== null)
  if (n < 2 || vals.length === 0) return <ChartEmpty>Çizilecek veri yok.</ChartEmpty>
  const max = Math.max(1, ...vals)
  const top = max <= 5 ? max : Math.ceil(max / 5) * 5
  const iw = width - M.l - M.r
  const ih = height - M.t - M.b
  const X = (i: number) => M.l + (i / (n - 1)) * iw
  const Y = (v: number) => M.t + ih - (v / top) * ih
  const ticks = [0, 0.5, 1].map((f) => Math.round(top * f * 10) / 10)
  const hov = frac === null ? kb : Math.round(frac * (n - 1))
  const path = (vs: Array<number | null>) => {
    let d = ''
    vs.forEach((v, i) => {
      if (v === null) return
      d += `${d && vs[i - 1] !== null ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)} `
    })
    return d.trim()
  }
  const summary = `${label}: ${series.map((s) => { const last = [...s.values].reverse().find((v) => v !== null); return `${s.name} son değer ${last === undefined ? 'yok' : fmtNum(last)}` }).join(', ')}; ${labels[0]} ile ${labels[n - 1]} arası`
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); setKb((k) => Math.min(n - 1, (k ?? -1) + 1)) }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); setKb((k) => Math.max(0, (k ?? n) - 1)) }
    else if (e.key === 'Escape') setKb(null)
  }
  return (
    <div className={cx('cht cht-block', className)}>
      <svg className="cht-line-svg" viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label={summary} tabIndex={0} onPointerMove={onMove} onPointerLeave={() => setFrac(null)} onKeyDown={onKey} onBlur={() => setKb(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line className="cht-grid-l" x1={M.l} x2={width - M.r} y1={Y(t)} y2={Y(t)} />
            <text className="cht-axis" x={M.l - 6} y={Y(t)} textAnchor="end" dominantBaseline="central">{fmtNum(t)}</text>
          </g>
        ))}
        {[0, Math.floor((n - 1) / 2), n - 1].filter((v, i, a) => a.indexOf(v) === i).map((i) => (
          <text key={i} className="cht-axis" x={X(i)} y={height - 5} textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}>{labels[i]}</text>
        ))}
        {series.map((s) => (
          <path key={s.name} className={cx('cht-line', toneClass(s.tone ?? 'brand'), s.dashed && 'dash')} d={path(s.values)} fill="none" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" pathLength={100} />
        ))}
        {hov !== null && (
          <g>
            <line className="cht-guide" x1={X(hov)} x2={X(hov)} y1={M.t} y2={M.t + ih} />
            {series.map((s) => (s.values[hov] === null || s.values[hov] === undefined ? null : <circle key={s.name} className={cx('cht-dot', toneClass(s.tone ?? 'brand'))} cx={X(hov)} cy={Y(s.values[hov]!)} r={3.5} />))}
          </g>
        )}
      </svg>
      {hov !== null && (
        <ChartTip x={(X(hov) / width) * 100} y={4}>
          <span className="cht-tip-h">{labels[hov]}</span>
          {series.map((s) => (
            <span key={s.name} className="cht-tip-r">
              <span className={cx('cht-key', toneClass(s.tone ?? 'brand'))} />
              {s.name}: <b>{s.values[hov] === null || s.values[hov] === undefined ? '-' : fmtNum(s.values[hov]!)}</b>
            </span>
          ))}
        </ChartTip>
      )}
      <ul className="cht-legend">
        {series.map((s) => (
          <li key={s.name}>
            <span className={cx('cht-key', toneClass(s.tone ?? 'brand'), s.dashed && 'dash')} aria-hidden="true" />
            {s.name}
          </li>
        ))}
      </ul>
    </div>
  )
}

export interface BurndownProps {
  /** Dönem başındaki toplam iş. */
  total: number
  /** Gün gün kalan iş; henüz gelmemiş günler null. */
  remaining: Array<number | null>
  labels: string[]
  label?: string
  width?: number
  height?: number
}

/** Burndown: ideal çizgi (kesikli) ile gerçek kalan iş. */
export function Burndown({ total, remaining, labels, label = 'Burndown', width, height }: BurndownProps) {
  const n = labels.length
  const ideal = labels.map((_, i) => Math.round((total * (1 - i / Math.max(1, n - 1))) * 10) / 10)
  return <LineChart label={label} labels={labels} width={width} height={height} series={[{ name: 'İdeal', values: ideal, tone: 'neutral', dashed: true }, { name: 'Kalan', values: remaining, tone: 'brand' }]} />
}

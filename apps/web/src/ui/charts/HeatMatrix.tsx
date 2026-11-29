import { cx } from '../cx'
import { clamp } from './tone'

export interface HeatPoint {
  probability: number
  impact: number
}

export interface HeatMatrixProps {
  items: HeatPoint[]
  label?: string
  cell?: number
  className?: string
}

const level = (v: number) => (v >= 15 ? 'h' : v >= 8 ? 'm' : 'l')
const NAME = { h: 'yüksek', m: 'orta', l: 'düşük' } as const

/** Olasılık × etki ısı matrisi (5×5): her hücrede risk sayısı; renk seviye eşikleriyle aynı (≥15 yüksek, ≥8 orta). */
export function HeatMatrix({ items, label = 'Risk matrisi', cell = 22, className }: HeatMatrixProps) {
  const L = 16
  const gap = 2
  const size = L + 5 * (cell + gap)
  const count: number[][] = Array.from({ length: 6 }, () => Array.from({ length: 6 }, () => 0))
  const by = { h: 0, m: 0, l: 0 }
  for (const it of items) {
    const p = clamp(Math.round(it.probability), 1, 5)
    const i = clamp(Math.round(it.impact), 1, 5)
    count[p]![i]! += 1
    by[level(p * i)] += 1
  }
  const summary = `${label}: ${items.length} risk; yüksek ${by.h}, orta ${by.m}, düşük ${by.l}`
  return (
    <svg className={cx('cht-heat', className)} width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={summary}>
      {[5, 4, 3, 2, 1].map((p, row) =>
        [1, 2, 3, 4, 5].map((i) => {
          const n = count[p]![i]!
          const x = L + (i - 1) * (cell + gap)
          const y = row * (cell + gap)
          const lv = level(p * i)
          return (
            <g key={`${p}-${i}`}>
              <rect className={cx('cht-hc', lv, n > 0 && 'on')} x={x} y={y} width={cell} height={cell} rx={4} />
              {n > 0 && <text className={cx('cht-hn', lv)} x={x + cell / 2} y={y + cell / 2} textAnchor="middle" dominantBaseline="central" fontSize={Math.round(cell * 0.5)}>{n}</text>}
              <title>{`Olasılık ${p}, etki ${i}: ${n} risk (${NAME[lv]})`}</title>
            </g>
          )
        }),
      )}
      <text className="cht-axis" x={L / 2 - 1} y={(5 * (cell + gap)) / 2} textAnchor="middle" dominantBaseline="central" transform={`rotate(-90 ${L / 2 - 1} ${(5 * (cell + gap)) / 2})`}>olasılık</text>
      <text className="cht-axis" x={L + (5 * (cell + gap)) / 2} y={size - 2} textAnchor="middle">etki</text>
    </svg>
  )
}

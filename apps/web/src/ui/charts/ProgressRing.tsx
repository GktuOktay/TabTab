import { cx } from '../cx'
import { clamp, toneClass, type ChartTone } from './tone'

export interface ProgressRingProps {
  /** 0-100. */
  value: number
  size?: number
  stroke?: number
  /** `auto`: %100'de yeşil, aksi halde marka rengi. */
  tone?: ChartTone | 'auto'
  /** Erişilebilir ad ("Faz 2 ilerleme"); değer eklenir. */
  label?: string
  /** Ortadaki metin; varsayılan `%değer`. `false`: gizle. */
  text?: string | false
  className?: string
}

/** Dairesel ilerleme: ark çizilerek girer (stroke-dasharray). */
export function ProgressRing({ value, size = 48, stroke = 5, tone = 'auto', label = 'İlerleme', text, className }: ProgressRingProps) {
  const v = Math.round(clamp(Number.isFinite(value) ? value : 0, 0, 100))
  const r = (size - stroke) / 2
  const c = size / 2
  const t: ChartTone = tone === 'auto' ? (v >= 100 ? 'success' : 'brand') : tone
  const shown = text === undefined ? `%${v}` : text
  return (
    <svg className={cx('cht-ring', toneClass(t), className)} width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${label}: %${v}`}>
      <circle className="cht-track" cx={c} cy={c} r={r} fill="none" strokeWidth={stroke} />
      {v > 0 && <circle className="cht-arc" cx={c} cy={c} r={r} fill="none" strokeWidth={stroke} strokeLinecap="round" pathLength={100} strokeDasharray={`${v} 100`} transform={`rotate(-90 ${c} ${c})`} />}
      {shown !== false && <text className="cht-ring-t" x={c} y={c} textAnchor="middle" dominantBaseline="central" fontSize={Math.max(9, Math.round(size * 0.27))}>{shown}</text>}
    </svg>
  )
}

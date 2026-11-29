import { cx } from '../cx'
import { ChartTip } from './ChartTip'
import { fmtNum, toneClass, useFraction, type ChartTone } from './tone'

export interface SparklineProps {
  values: number[]
  width?: number
  height?: number
  tone?: ChartTone
  /** Erişilebilir ad ("Son 7 gün etkinlik"); özet (aralık, son değer) eklenir. */
  label?: string
  /** İpucunda gösterilecek nokta etiketleri (values ile aynı uzunlukta). */
  labels?: string[]
  /** Dekoratif kullanım (yanında metin varsa): ekran okuyucudan gizler. */
  decorative?: boolean
  className?: string
}

/** Küçük çizgi grafik: çizilerek girer, son nokta vurgulu, üzerine gelince değer ipucu. */
export function Sparkline({ values, width = 96, height = 28, tone = 'brand', label = 'Eğilim', labels, decorative, className }: SparklineProps) {
  const { frac, setFrac, onMove } = useFraction()
  const pad = 3
  const n = values.length
  const ok = n >= 2
  const min = ok ? Math.min(...values) : 0
  const max = ok ? Math.max(...values) : 0
  const span = max - min || 1
  const px = (i: number) => pad + (i / Math.max(1, n - 1)) * (width - pad * 2)
  const py = (v: number) => height - pad - ((v - min) / span) * (height - pad * 2)
  const pts = values.map((v, i) => [px(i), py(v)] as const)
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')
  const area = `${d} L${px(n - 1).toFixed(1)} ${height - pad} L${px(0).toFixed(1)} ${height - pad} Z`
  const hov = frac === null ? null : Math.round(frac * (n - 1))
  const summary = ok ? `${label}: ${n} nokta, en düşük ${fmtNum(min)}, en yüksek ${fmtNum(max)}, son ${fmtNum(values[n - 1]!)}` : `${label}: veri yok`
  return (
    <span className={cx('cht cht-inline', toneClass(tone), className)}>
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': summary })}
        onPointerMove={ok ? onMove : undefined}
        onPointerLeave={() => setFrac(null)}
      >
        {ok ? (
          <>
            <path className="cht-area" d={area} />
            <path className="cht-line" d={d} fill="none" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" pathLength={100} />
            <circle className="cht-dot" cx={pts[hov ?? n - 1]![0]} cy={pts[hov ?? n - 1]![1]} r={2.5} />
          </>
        ) : (
          <line className="cht-flat" x1={pad} x2={width - pad} y1={height / 2} y2={height / 2} strokeWidth={1.5} strokeDasharray="3 3" />
        )}
      </svg>
      {ok && hov !== null && (
        <ChartTip x={(pts[hov]![0] / width) * 100} y={0}>
          {labels?.[hov] ? `${labels[hov]}: ` : ''}
          <b>{fmtNum(values[hov]!)}</b>
        </ChartTip>
      )}
    </span>
  )
}

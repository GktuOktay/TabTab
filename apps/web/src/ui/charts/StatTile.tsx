import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react'
import { cx } from '../cx'
import { useCountUp } from '../motion'
import { Sparkline } from './Sparkline'
import { toneClass, type ChartTone } from './tone'

export interface StatTileProps {
  label: string
  value: number | string
  /** Verilirse kart bağlantı olur (hover'da hafifçe yükselir). */
  to?: string
  icon?: ReactNode
  /** Üst şerit rengi (anlam ek olarak metinle de verilir). */
  tone?: ChartTone
  /** Önceki döneme göre değişim (sayı, birimli: örn. 12 → +12). */
  delta?: number
  deltaUnit?: string
  /** Artış iyi mi kötü mü: renk için. Varsayılan: artış iyi. */
  goodWhen?: 'up' | 'down'
  /** Kısa açıklama ("son 7 gün"). */
  hint?: string
  /** Küçük eğilim çizgisi için nokta dizisi (≥2). */
  series?: number[]
  className?: string
}

/** KPI karosu: değer (sayı ise sayarak girer), değişim oku ve küçük eğilim çizgisi. Sıfır değerde sönük. */
export function StatTile({ label, value, to, icon, tone = 'neutral', delta, deltaUnit = '', goodWhen = 'up', hint, series, className }: StatTileProps) {
  const num = typeof value === 'number' ? value : null
  const counted = useCountUp(num ?? 0)
  const dir = delta === undefined ? null : delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat'
  const good = dir === null || dir === 'flat' ? null : dir === goodWhen
  const Icon = dir === 'up' ? ArrowUpRight : dir === 'down' ? ArrowDownRight : Minus
  const body = (
    <>
      <span className="kpi-n cht-tile-n tnum">{num === null ? value : counted}</span>
      <span className="kpi-l cht-tile-l">
        {icon}
        {label}
      </span>
      {(dir !== null || hint) && (
        <span className="cht-tile-m">
          {dir !== null && (
            <span className={cx('cht-delta', good === true && 'good', good === false && 'bad')}>
              <Icon size={12} strokeWidth={2} aria-hidden="true" />
              {delta! > 0 ? '+' : ''}
              {delta}
              {deltaUnit}
            </span>
          )}
          {hint && <span className="subtlest">{hint}</span>}
        </span>
      )}
      {series && series.length >= 2 && <Sparkline className="cht-tile-s" values={series} width={72} height={24} tone={tone === 'neutral' ? 'brand' : tone} decorative />}
    </>
  )
  const cls = cx('cht-tile', toneClass(tone), num === 0 && 'zero', to && 'lift', className)
  return to ? <Link className={cls} to={to}>{body}</Link> : <div className={cls}>{body}</div>
}

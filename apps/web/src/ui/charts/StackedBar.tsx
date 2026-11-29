import { useState } from 'react'
import { cx } from '../cx'
import { dyn } from '../dyn'
import { ChartEmpty, ChartTip } from './ChartTip'
import { toneClass, type ChartTone } from './tone'

export interface ChartSegment {
  label: string
  value: number
  tone?: ChartTone
}

export interface StackedBarProps {
  segments: ChartSegment[]
  /** Erişilebilir ad: "Teslim durumları". */
  label: string
  height?: number
  /** Bar altında renk/etiket/sayı açıklaması. */
  legend?: boolean
  empty?: string
  className?: string
}

/** Yığın çubuk: durum dağılımı. Dilimler soldan büyüyerek girer; üzerine gelince etiket ve sayı. */
export function StackedBar({ segments, label, height = 10, legend = true, empty = 'Henüz kayıt yok.', className }: StackedBarProps) {
  const [hot, setHot] = useState<number | null>(null)
  const segs = segments.filter((s) => s.value > 0)
  const total = segs.reduce((a, s) => a + s.value, 0)
  if (total === 0) return <ChartEmpty>{empty}</ChartEmpty>
  const mids = segs.map((s, i) => ((segs.slice(0, i).reduce((a, x) => a + x.value, 0) + s.value / 2) / total) * 100)
  const summary = `${label}: ${segs.map((s) => `${s.label} ${s.value}`).join(', ')} (toplam ${total})`
  return (
    <div className={cx('cht cht-block', className)}>
      <div className="cht-stack" role="img" aria-label={summary} ref={dyn({ '--cht-h': `${height}px` })} onPointerLeave={() => setHot(null)}>
        {segs.map((s, i) => (
          <i key={s.label} className={cx('cht-seg', toneClass(s.tone ?? 'brand'), hot === i && 'on')} ref={dyn({ '--cht-v': s.value })} onPointerEnter={() => setHot(i)} />
        ))}
      </div>
      {hot !== null && (
        <ChartTip x={mids[hot]!} y={0}>
          {segs[hot]!.label}: <b>{segs[hot]!.value}</b> (%{Math.round((segs[hot]!.value / total) * 100)})
        </ChartTip>
      )}
      {legend && (
        <ul className="cht-legend">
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

import type { ReactNode } from 'react'
import { dyn } from '../dyn'

/** Grafik ipucu: kapsayıcıya (`.cht`) göre yüzde konumlu, ekran okuyuculardan gizli (özet zaten aria-label'da). */
export function ChartTip({ x, y = 0, children }: { x: number; y?: number; children: ReactNode }) {
  return (
    <div className="cht-tip" aria-hidden="true" ref={dyn({ '--cht-x': `${x}%`, '--cht-y': `${y}%` })}>
      {children}
    </div>
  )
}

export function ChartEmpty({ children = 'Henüz veri yok.' }: { children?: ReactNode }) {
  return <p className="cht-empty">{children}</p>
}

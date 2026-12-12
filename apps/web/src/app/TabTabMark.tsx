import { useId } from 'react'
import { L_E1, L_E2, L_RIM, L_SHINE, M_A1, M_A2, RIM_STOPS, SHINE_STOPS, S_A1, S_A2, TILE_RX, variantFor } from './logoGeometry'
import './logo.css'

export interface TabTabMarkProps {
  size?: number
  hero?: boolean
  busy?: boolean
  animate?: boolean
  /** Yalnız iç içe SVG için konum (eski hero kullanımı spec 0017 ile kalktı). */
  x?: number
  y?: number
}

/** TabTab logosu ⇥⇥: dekoratif tek inline SVG; boyuta göre lm-s / lm-m / lm-l. Renk ve hareket yalnız sınıfla (logo.css). */
export function TabTabMark({ size = 16, hero = false, busy = false, animate = false, x, y }: TabTabMarkProps) {
  const uid = `lm${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const variant = variantFor(size, hero)
  const cls = ['logo-mark', variant, hero && 'lm-hero', animate && 'lm-in', busy && 'lm-busy'].filter(Boolean).join(' ')
  const pos = x !== undefined && y !== undefined ? { x, y } : {}
  const small = variant === 'lm-s'
  const large = variant === 'lm-l'
  return (
    <svg className={cls} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" {...pos}>
      {small ? null : (
        <defs>
          <linearGradient id={`${uid}-t`} x1="0" y1="0" x2="1" y2="1">
            <stop className="lm-g1" offset="0" />
            <stop className="lm-g2" offset="1" />
          </linearGradient>
          {large ? (
            <>
              <linearGradient id={`${uid}-sh`} x1="0" y1="0" x2="0" y2="1">
                {SHINE_STOPS.map((s, i) => (
                  <stop key={s.offset} className={i === 0 ? 'lm-sh1' : 'lm-sh2'} offset={s.offset} stopOpacity={s.opacity} />
                ))}
              </linearGradient>
              <linearGradient id={`${uid}-rm`} x1="0" y1="0" x2="0" y2="1">
                {RIM_STOPS.map((s, i) => (
                  <stop key={s.offset} className={i === 0 ? 'lm-rm1' : 'lm-rm2'} offset={s.offset} stopOpacity={s.opacity} />
                ))}
              </linearGradient>
            </>
          ) : null}
        </defs>
      )}
      {small ? <rect className="lm-tile" width="24" height="24" rx={TILE_RX} /> : <rect className="lm-tile" width="24" height="24" rx={TILE_RX} fill={`url(#${uid}-t)`} />}
      {large ? (
        <>
          <path className="lm-shine lm-d3" d={L_SHINE} fill={`url(#${uid}-sh)`} />
          <rect className="lm-rim lm-d3" {...L_RIM} strokeWidth="1" fill="none" stroke={`url(#${uid}-rm)`} />
          <path className="lm-e2 lm-d3" d={L_E2} />
          <path className="lm-e1 lm-d3" d={L_E1} />
        </>
      ) : null}
      <path className="lm-a1 lm-d1" d={small ? S_A1 : M_A1} />
      <path className="lm-a2 lm-d2" d={small ? S_A2 : M_A2} />
    </svg>
  )
}

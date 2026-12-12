/** TabTab işareti geometrisi (spec-0015, art-direction §1). Tek 24x24 ızgara; tüm değerler sabit. */
export const GRID = 24
export const TILE_RX = 6
export const TILE_RX_RATIO = 0.25
export const FAVICON_VIEWBOX = '0 0 32 32'
export const FAVICON_TRANSFORM = 'scale(1.3333)'

/** lm-s: dolu çokgen oklar (soluk ok 1, baskın ok 2); favicon aynı dizgileri kullanır. */
export const S_A1 = 'M3 6H6V4.5L11.5 7.5L6 10.5V9H3ZM14 4.5H17V10.5H14Z'
export const S_A2 = 'M7 15H10V13.5L15.5 16.5L10 19.5V18H7ZM18 13.5H21V19.5H18Z'

/** lm-m / lm-l: yuvarlak uçlu çizgi oklar. */
export const M_A1 = 'M4.5 7H11.5M8.75 4.25L11.5 7L8.75 9.75M15 4.25V9.75'
export const M_A2 = 'M7.5 17H15.5M12.75 14.25L15.5 17L12.75 19.75M19 14.25V19.75'

/** lm-l katmanları. */
export const L_SHINE = 'M0 6A6 6 0 0 1 6 0H18A6 6 0 0 1 24 6Z'
export const L_RIM = { x: 0.5, y: 0.5, width: 23, height: 23, rx: 5.5 } as const
export const L_E1 = 'M9.35 14.25L12.1 17L9.35 19.75'
export const L_E2 = 'M5.95 14.25L8.7 17L5.95 19.75'

/** Degrade durakları (offset, stop-opacity). */
export const SHINE_STOPS = [
  { offset: 0, opacity: 0.3 },
  { offset: 0.5, opacity: 0 },
  { offset: 1, opacity: 0 },
] as const
export const RIM_STOPS = [
  { offset: 0, opacity: 0.45 },
  { offset: 1, opacity: 0 },
] as const

export type LogoVariant = 'lm-s' | 'lm-m' | 'lm-l'

/** Eşikler: <32 lm-s, 32..47 lm-m, >=48 ya da hero lm-l. */
export function variantFor(size: number, hero = false): LogoVariant {
  if (hero || size >= 48) return 'lm-l'
  return size < 32 ? 'lm-s' : 'lm-m'
}

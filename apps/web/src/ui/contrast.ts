/** WCAG 2.x kontrast oranı yardımcıları (renk zemininde okunabilir metin rengi seçimi). */

const WHITE = '#ffffff'
const BLACK = '#000000'

/** `#rgb` / `#rrggbb` → [r, g, b] (0-255); tanınmayan biçim için null. */
export function parseHex(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  const h = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1]
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number]
}

/** WCAG göreli parlaklık (0 = siyah, 1 = beyaz). */
export function relativeLuminance([r, g, b]: [number, number, number]): number {
  const lin = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/** İki hex renk arasındaki kontrast oranı (1–21); biri çözümlenemezse null. */
export function contrastRatio(a: string, b: string): number | null {
  const ra = parseHex(a)
  const rb = parseHex(b)
  if (!ra || !rb) return null
  const la = relativeLuminance(ra)
  const lb = relativeLuminance(rb)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/**
 * Zemin üzerinde en yüksek kontrastı veren metin rengi (saf siyah ya da saf beyaz).
 * Her zemin için max(beyaz, siyah) kontrastı >= 4.58:1 olduğundan WCAG AA (4.5:1) sağlanır.
 * Çözümlenemeyen renkte beyaz döner (mevcut varsayılan).
 */
export function readableTextOn(background: string): string {
  const onWhite = contrastRatio(background, WHITE)
  const onBlack = contrastRatio(background, BLACK)
  if (onWhite === null || onBlack === null) return WHITE
  return onWhite >= onBlack ? WHITE : BLACK
}

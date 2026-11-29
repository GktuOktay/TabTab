/** `HH:MM` (24 saat) → [saat, dakika]; geçersiz/boş değer null. */
export function parseTime(v: string | undefined): [number, number] | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(v ?? '')
  if (!m) return null
  const h = Number(m[1])
  const mi = Number(m[2])
  return h < 24 && mi < 60 ? [h, mi] : null
}

export const pad2 = (n: number) => String(n).padStart(2, '0')
export const fmt = (h: number, m: number) => `${pad2(h)}:${pad2(m)}`

/** "ertesi gün 07:00'a kadar" ipucu: bitiş başlangıçtan önceyse aralık gece yarısını geçer. */
export function rangeHint(start: string, end: string): string | null {
  const a = parseTime(start)
  const b = parseTime(end)
  if (!a || !b) return null
  return b[0] * 60 + b[1] < a[0] * 60 + a[1] ? `ertesi gün ${fmt(b[0], b[1])}'a kadar` : null
}

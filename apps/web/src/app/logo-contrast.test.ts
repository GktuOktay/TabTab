import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync('src/styles/tokens.css', 'utf8')

/** Üç tema bloğu: :root, prefers-color-scheme dark, [data-theme="dark"]. */
const lightBlock = css.slice(css.indexOf(':root{') >= 0 ? css.indexOf(':root{') : css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)'))
const mediaStart = css.indexOf('@media (prefers-color-scheme: dark)')
const mediaBlock = css.slice(mediaStart, css.indexOf('\n}}', mediaStart) + 3)
const darkStart = css.indexOf(':root[data-theme="dark"]{')
const darkBlock = css.slice(darkStart, css.indexOf('\n}', darkStart) + 2)

const tok = (block: string, name: string): string => {
  const m = block.match(new RegExp(`${name}\\s*:\\s*(#[0-9a-fA-F]{6})\\b`))
  if (!m) throw new Error(`${name} yok`)
  return m[1]!.toUpperCase()
}
const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!
}
const ratio = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

describe('logo token kontrastı (spec-0015 AC-4)', () => {
  const themes = [
    ['açık', lightBlock],
    ['koyu (prefers-color-scheme)', mediaBlock],
    ['koyu (data-theme)', darkBlock],
  ] as const

  it.each(themes)('%s: ok renkleri tile uçlarına >= 3:1', (_n, b) => {
    const [a, bb, fg, soft] = [tok(b, '--logo-a'), tok(b, '--logo-b'), tok(b, '--logo-fg'), tok(b, '--logo-fg-soft')]
    for (const ground of [a, bb]) {
      expect(ratio(fg, ground)).toBeGreaterThanOrEqual(3)
      expect(ratio(soft, ground)).toBeGreaterThanOrEqual(3)
    }
  })

  it.each(themes)('%s: tile uçları --bg, --surface ve --brand-soft ile >= 3:1', (_n, b) => {
    const bg = tok(b, '--bg')
    const surface = tok(b, '--surface')
    const brandSoft = tok(b, '--brand-soft')
    for (const t of [tok(b, '--logo-a'), tok(b, '--logo-b')]) for (const g of [bg, surface, brandSoft]) expect(ratio(t, g)).toBeGreaterThanOrEqual(3)
  })

  it('belgelenmiş değerler (art-direction §2)', () => {
    expect(ratio(tok(lightBlock, '--logo-fg-soft'), tok(lightBlock, '--logo-a'))).toBeCloseTo(3.3, 1)
    expect(ratio(tok(darkBlock, '--logo-fg-soft'), tok(darkBlock, '--logo-b'))).toBeCloseTo(3.38, 1)
  })

  it('üç blok aynı koyu değerleri taşır', () => {
    for (const n of ['--logo-a', '--logo-b', '--logo-fg', '--logo-fg-soft', '--logo-shine']) expect(tok(mediaBlock, n)).toBe(tok(darkBlock, n))
  })

  it('kullanılan her var(--logo-*) üç tema bloğunda tanımlı', () => {
    const used = new Set<string>()
    for (const f of ['src/app/logo.css']) for (const m of readFileSync(f, 'utf8').matchAll(/var\((--logo-[a-z-]+)\)/g)) used.add(m[1]!)
    expect(used.size).toBeGreaterThan(0)
    for (const n of used) for (const [, b] of themes) expect(b, n).toMatch(new RegExp(`${n}\\s*:`))
  })
})

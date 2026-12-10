import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const tokens = readFileSync('src/styles/tokens.css', 'utf8')

function block(open: string): Record<string, string> {
  const i = tokens.indexOf(open)
  expect(i, open).toBeGreaterThanOrEqual(0)
  const body = tokens.slice(i + open.length, tokens.indexOf('}', i))
  return Object.fromEntries([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]))
}
const themes = { light: block(':root{'), dark: block(':root[data-theme="dark"]{') }

/** Yalnız opak #RRGGBB; alfalı (#RRGGBBAA) değerler dışı. */
const lum = (hex: string): number => {
  const m = /^#([0-9a-f]{6})$/i.exec(hex)
  expect(m, `opak renk bekleniyor: ${hex}`).not.toBeNull()
  const [r, g, b] = [0, 2, 4].map((o) => parseInt(m![1]!.slice(o, o + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}
const ratio = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

// Etiket/girdi metni (--text, --text-subtle), auth-links (--link), toggle simgesi (--text-subtlest, .input .i).
const TEXT = ['--text', '--text-subtle', '--link']
const ICON = ['--text-subtlest']

describe('auth kontrastı (spec-0013 AC-12b): token çiftleri --surface üstünde', () => {
  for (const [name, t] of Object.entries(themes)) {
    for (const k of TEXT) it(`${name}: ${k} >= 4.5:1`, () => expect(ratio(t[k]!, t['--surface']!)).toBeGreaterThanOrEqual(4.5))
    for (const k of ICON) it(`${name}: ${k} (simge) >= 3:1`, () => expect(ratio(t[k]!, t['--surface']!)).toBeGreaterThanOrEqual(3))
  }
  it('formül sağlaması: siyah/beyaz = 21', () => expect(Math.round(ratio('#000000', '#ffffff'))).toBe(21))
})

describe('yükleniyor/devre dışı birincil düğme kontrastı (spec-0014 AC-9, G-8)', () => {
  for (const [name, t] of Object.entries(themes)) {
    it(`${name}: busy --text-inverse / --brand >= 4.5:1`, () => expect(ratio(t['--text-inverse']!, t['--brand']!)).toBeGreaterThanOrEqual(4.5))
    it(`${name}: yalnız disabled --text-subtle / --brand-soft >= 3:1`, () => expect(ratio(t['--text-subtle']!, t['--brand-soft']!)).toBeGreaterThanOrEqual(3))
  }
  it('ui.css busy birincil kuralı --brand + --text-inverse kullanır', () => {
    const css = readFileSync('src/ui/ui.css', 'utf8')
    expect(css).toMatch(/\.btn\.btn-primary\[aria-busy="true"\][^{]*\{background:var\(--brand\);color:var\(--text-inverse\)/)
  })
})

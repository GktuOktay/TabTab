import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const tokens = readFileSync('src/styles/tokens.css', 'utf8')

function block(open: string): Record<string, string> {
  const i = tokens.indexOf(open)
  expect(i, open).toBeGreaterThanOrEqual(0)
  const body = tokens.slice(i + open.length, tokens.indexOf('}', i))
  return Object.fromEntries([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]))
}
const themes = {
  light: block(':root{'),
  dark: block(':root[data-theme="dark"]{'),
  'koyu OS': block('@media (prefers-color-scheme: dark){ :root:not([data-theme="light"]){'),
}

type Rgb = [number, number, number]
/** #RRGGBB ya da #RRGGBBAA; alfa verilen zeminle karıştırılır. */
function rgb(hex: string, over?: Rgb): Rgb {
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(hex)
  expect(m, `renk bekleniyor: ${hex}`).not.toBeNull()
  const c = [0, 2, 4].map((o) => parseInt(m![1]!.slice(o, o + 2), 16)) as Rgb
  if (!m![2]) return c
  expect(over, `alfalı renk için zemin gerekir: ${hex}`).toBeDefined()
  const a = parseInt(m![2], 16) / 255
  return c.map((v, i) => v * a + over![i]! * (1 - a)) as Rgb
}
const lum = ([r, g, b]: Rgb): number => {
  const [R, G, B] = [r, g, b].map((v) => v / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * R! + 0.7152 * G! + 0.0722 * B!
}
const ratio = (fg: string, bg: string): number => {
  const base = rgb(bg)
  const [hi, lo] = [lum(rgb(fg, base)), lum(base)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

describe('panel kontrastı (spec-0017 AC-10)', () => {
  for (const [name, t] of Object.entries(themes)) {
    it(`${name}: --panel-* tanımlı`, () => {
      for (const k of ['--panel-bg', '--panel-ink', '--panel-sub', '--panel-mute', '--panel-line', '--panel-acc']) expect(t[k], k).toBeDefined()
    })
    for (const k of ['--panel-ink', '--panel-sub', '--panel-acc']) it(`${name}: ${k} >= 4.5:1`, () => expect(ratio(t[k]!, t['--panel-bg']!)).toBeGreaterThanOrEqual(4.5))
    it(`${name}: --panel-mute >= 3:1`, () => expect(ratio(t['--panel-mute']!, t['--panel-bg']!)).toBeGreaterThanOrEqual(3))
    for (const k of ['--text', '--text-subtle', '--link', '--text-subtlest']) it(`${name}: form ${k} / --bg >= 4.5:1`, () => expect(ratio(t[k]!, t['--bg']!)).toBeGreaterThanOrEqual(4.5))
  }
  it('formül sağlaması: siyah/beyaz = 21', () => expect(Math.round(ratio('#000000', '#ffffff'))).toBe(21))
})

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

/** var(--x) takma adlarını aynı temada çöz. */
const val = (t: Record<string, string>, k: string): string => {
  let v = t[k]
  for (let n = 0; v !== undefined && v.startsWith('var(') && n < 5; n++) v = t[v.slice(4, -1)]
  expect(v, k).toBeDefined()
  return v!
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
  for (const [name, t] of Object.entries(themes)) {
    const dark = name !== 'light'
    it(`${name}: --auth-* tanımlı`, () => {
      for (const k of ['--auth-bg', '--auth-field', '--auth-field-hover', '--auth-text', '--auth-subtle', '--auth-subtlest', '--auth-line', '--auth-input-border']) expect(t[k], k).toBeDefined()
    })
    if (dark) {
      it(`${name}: koyu değerler (seçenek B)`, () => {
        expect(t['--panel-bg']).toBe('#0A1830')
        expect([t['--auth-bg'], t['--auth-field'], t['--auth-text'], t['--auth-subtle'], t['--auth-subtlest'], t['--auth-line'], t['--auth-input-border']]).toEqual(['#15233B', '#0F1B30', '#E6EDF7', '#AFBED4', '#93A3BC', '#A9C4EE2B', '#6F819E'])
      })
    } else {
      it('light: --auth-* takma ad, görünüm değişmez', () => {
        expect([t['--auth-bg'], t['--auth-field'], t['--auth-text'], t['--auth-subtle'], t['--auth-subtlest'], t['--auth-input-border']]).toEqual(['var(--bg)', 'var(--surface)', 'var(--text)', 'var(--text-subtle)', 'var(--text-subtlest)', 'var(--border-input)'])
        expect(t['--panel-bg']).toBe('#0C2348')
      })
    }
    const bg = val(t, '--auth-bg')
    const field = val(t, '--auth-field')
    const fg = (k: string) => val(t, k)
    for (const k of ['--auth-text', '--auth-subtle', '--auth-subtlest']) it(`${name}: ${k} / auth-bg >= 4.5:1`, () => expect(ratio(fg(k), bg)).toBeGreaterThanOrEqual(4.5))
    for (const k of ['--auth-text', '--auth-subtlest']) it(`${name}: ${k} / auth-field >= 4.5:1`, () => expect(ratio(fg(k), field)).toBeGreaterThanOrEqual(4.5))
    it(`${name}: bağlantı / auth-bg ve auth-field >= 4.5:1`, () => {
      expect(ratio(fg('--link'), bg)).toBeGreaterThanOrEqual(4.5)
      expect(ratio(fg('--link'), field)).toBeGreaterThanOrEqual(4.5)
    })
    it(`${name}: hata metni / auth-bg >= 4.5:1`, () => expect(ratio(fg('--danger'), bg)).toBeGreaterThanOrEqual(4.5))
    it(`${name}: hata metni / hata kutusu >= 4.5:1`, () => expect(ratio(fg('--danger'), fg('--danger-soft'))).toBeGreaterThanOrEqual(4.5))
    it(`${name}: girdi kenarlığı / auth-bg ve auth-field >= 3:1`, () => {
      expect(ratio(fg('--auth-input-border'), bg)).toBeGreaterThanOrEqual(3)
      expect(ratio(fg('--auth-input-border'), field)).toBeGreaterThanOrEqual(3)
    })
    it(`${name}: birincil düğme yazısı / marka >= 4.5:1`, () => expect(ratio(fg('--text-inverse'), fg('--brand'))).toBeGreaterThanOrEqual(4.5))
  }
  it('formül sağlaması: siyah/beyaz = 21', () => expect(Math.round(ratio('#000000', '#ffffff'))).toBe(21))
})

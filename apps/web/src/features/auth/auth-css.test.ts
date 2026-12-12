import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync('src/features/auth/auth.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

/** Elle yazılmış parantez sayan ayrıştırıcı: üst düzey (ve @media içi) blokları {seçici, gövde} olarak döndürür. */
function blocks(src: string): { head: string; body: string }[] {
  const out: { head: string; body: string }[] = []
  let depth = 0
  let start = 0
  let head = ''
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (ch === '{') {
      if (depth === 0) {
        head = src.slice(start, i).trim()
        start = i + 1
      }
      depth++
    } else if (ch === '}') {
      depth--
      if (depth === 0) {
        out.push({ head, body: src.slice(start, i) })
        start = i + 1
      }
    }
  }
  expect(depth).toBe(0)
  return out
}
const flat = (src: string): { head: string; body: string }[] =>
  blocks(src).flatMap((b) => (b.head.startsWith('@media') ? flat(b.body) : [b]))

const ALLOWED = new Set(['transform', 'opacity', 'stroke-dashoffset', 'stroke-dasharray'])
const LAYOUT = /^(width|height|top|left|right|bottom|margin[\w-]*|padding[\w-]*|inset[\w-]*|border[\w-]*width|font[\w-]*|line-height|gap|flex[\w-]*|min-[\w-]+|max-[\w-]+)$/
const decls = (body: string) => body.split(';').map((d) => d.trim()).filter(Boolean).map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()] as const)

describe('auth.css hareket kuralları (spec-0013 AC-13, REQ-7/8)', () => {
  const kf = blocks(css).filter((b) => b.head.startsWith('@keyframes'))

  it('@keyframes yalnız lp-* (6), card-rise, auth-error-in; yalnız transform/opacity/stroke-dashoffset/stroke-dasharray canlandırır', () => {
    expect(kf.map((k) => k.head).sort()).toEqual(
      ['@keyframes lp-blink', '@keyframes lp-draw', '@keyframes lp-fade', '@keyframes lp-pop', '@keyframes lp-show', '@keyframes lp-slide', '@keyframes card-rise', '@keyframes auth-error-in'].sort(),
    )
    for (const k of kf) {
      for (const frame of blocks(k.body)) for (const [prop] of decls(frame.body)) expect(ALLOWED.has(prop), `${k.head}: ${prop}`).toBe(true)
    }
  })

  it('transition/transition-property: all yok, yerleşim özelliği yok', () => {
    const found: string[] = []
    for (const b of flat(css)) {
      for (const [prop, val] of decls(b.body)) {
        if (prop !== 'transition' && prop !== 'transition-property') continue
        found.push(val)
        expect(val).not.toMatch(/(^|[\s,])all([\s,]|$)/)
        for (const name of val.split(',').map((p) => p.trim().split(/\s+/)[0]!)) expect(LAYOUT.test(name), name).toBe(false)
      }
    }
    expect(found.length).toBeGreaterThan(0)
  })

  const mustStop = ['.auth-panel *', '.auth-enter .auth-card', '.auth-error']
  const ctx = [
    ['OS reduce, full değil', '@media (prefers-reduced-motion: reduce)', ':root:not([data-motion="full"])'],
    ['reduced', '', ':root[data-motion="reduced"]'],
    ['off', '', ':root[data-motion="off"]'],
  ] as const
  for (const [name, media, prefix] of ctx) {
    it(`${name}: ${mustStop.join(', ')} animation:none`, () => {
      const scope = media ? blocks(css).filter((b) => b.head === media).flatMap((b) => flat(b.body)) : flat(css)
      const rules = scope.filter((b) => /(^|;)\s*animation\s*:\s*none\b/.test(b.body)).flatMap((b) => b.head.split(',').map((s) => s.trim().replace(/\s+/g, ' ')))
      for (const sel of mustStop) expect(rules, sel).toContain(`${prefix} ${sel}`)
      expect(rules.join(' ')).not.toMatch(/\.spin/)
    })
  }

  it('giriş keyframe: yalnız from (both ile statik son durum; lp-blink hariç); gecikme sınıfları lp-d1..d13 var', () => {
    for (const k of kf.filter((x) => /lp-(draw|show|fade|pop|slide)|card-rise|auth-error-in/.test(x.head))) expect(k.body, k.head).not.toMatch(/\bto\s*\{|100%/)
    for (let i = 1; i <= 13; i++) expect(css).toContain(`.lp-d${i}`)
  })

  it('art-* kalıntısı yok; panel renkleri yalnız token (sabit renk yok)', () => {
    expect(css).not.toMatch(/\bart-|auth-art|nf-art/)
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i)
  })

  it('.auth-page overflow-y:auto korunur; 900 px eşiği min-width ile', () => {
    expect(/\.auth-page\s*\{([^}]*)\}/.exec(css)![1]).toMatch(/overflow-y:\s*auto/)
    expect(css).toMatch(/@media \(min-width:\s*900px\)/)
  })
})

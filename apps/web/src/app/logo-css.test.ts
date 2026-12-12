import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync('src/app/logo.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

interface Rule { selector: string; body: string; media: string }

/** Elle yazılmış küçük ayrıştırıcı: @media ve @keyframes bir düzey iç içe. */
function parse(src: string): { rules: Rule[]; keyframes: Record<string, string> } {
  const rules: Rule[] = []
  const keyframes: Record<string, string> = {}
  const walk = (text: string, media: string) => {
    let i = 0
    while (i < text.length) {
      const open = text.indexOf('{', i)
      if (open < 0) break
      const head = text.slice(i, open).trim()
      let depth = 1
      let j = open + 1
      while (j < text.length && depth > 0) {
        if (text[j] === '{') depth++
        else if (text[j] === '}') depth--
        j++
      }
      const inner = text.slice(open + 1, j - 1)
      if (head.startsWith('@keyframes')) keyframes[head.replace('@keyframes', '').trim()] = inner
      else if (head.startsWith('@media')) walk(inner, head)
      else rules.push({ selector: head, body: inner, media })
      i = j
    }
  }
  walk(src, '')
  return { rules, keyframes }
}

/** (a,b,c) özgüllük; :not(x) argümanı sayılır, :root bir sözde sınıftır. */
function specificity(sel: string): [number, number, number] {
  const s = sel.replace(/:not\(([^)]*)\)/g, ' $1 ')
  const ids = (s.match(/#[\w-]+/g) ?? []).length
  const cls = (s.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g) ?? []).length
  const el = (s.replace(/\[[^\]]*\]|\.[\w-]+|#[\w-]+|:+[\w-]+/g, ' ').match(/(^|[\s>+~])[a-zA-Z][\w-]*/g) ?? []).length
  return [ids, cls, el]
}
const atLeast = (s: [number, number, number], t: [number, number, number]) => s[0] > t[0] || (s[0] === t[0] && (s[1] > t[1] || (s[1] === t[1] && s[2] >= t[2])))

const { rules, keyframes } = parse(css)
const props = (body: string) => body.split(';').map((d) => d.split(':')[0]!.trim()).filter(Boolean)

describe('logo.css (spec-0015 AC-7, AC-9)', () => {
  it('@keyframes yalnız transform, opacity, stroke-dashoffset, stroke-dasharray canlandırır', () => {
    expect(Object.keys(keyframes).length).toBeGreaterThanOrEqual(8)
    const allowed = new Set(['transform', 'opacity', 'stroke-dashoffset', 'stroke-dasharray'])
    for (const [n, k] of Object.entries(keyframes)) {
      const body = [...k.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]!).join(';')
      for (const p of props(body)) expect(allowed.has(p), `${n}: ${p}`).toBe(true)
    }
  })

  it('transition: all ve yerleşim özelliği yok; hover geçişi transform listeler', () => {
    const trans = rules.flatMap((r) => r.body.split(';')).map((d) => d.trim()).filter((d) => /^transition/.test(d))
    expect(trans.length).toBeGreaterThan(0)
    for (const t of trans) {
      expect(t).not.toMatch(/\ball\b/)
      expect(t).not.toMatch(/\b(width|height|top|left|right|bottom|margin|padding)\b/)
    }
    const hover = rules.find((r) => r.selector === '.lm-a2' && /transition:/.test(r.body))!
    expect(hover.body).toMatch(/transition:\s*transform\b/)
  })

  it('sonsuz animasyon yalnız .lm-busy .lm-a2 ve .lm-hero ... .lm-a2', () => {
    const inf = rules.filter((r) => /animation:[^;]*\binfinite\b/.test(r.body))
    expect(inf.length).toBeGreaterThan(0)
    for (const r of inf) expect(r.selector).toMatch(/^(\.lm-busy \.lm-a2|\.lm-hero(\.lm-in)? \.lm-a2)$/)
  })

  it('üç seçici ailesi hareketi kapatır; özgüllük >= (0,3,0) ve .lm-hero .lm-a2 üstünde', () => {
    const killers = rules.filter((r) => /animation:\s*none/.test(r.body))
    const sels = killers.map((r) => r.selector)
    expect(sels.some((s) => s.includes(':root:not([data-motion="full"])') && killers.find((k) => k.selector === s)!.media.includes('prefers-reduced-motion'))).toBe(true)
    expect(sels).toContain(':root[data-motion="reduced"] .logo-mark *')
    expect(sels).toContain(':root[data-motion="off"] .logo-mark *')
    const heroIn = specificity('.lm-hero.lm-in .lm-a2')
    for (const r of [...killers, ...rules.filter((x) => /^[^{]*\.lm-a2$/.test(x.selector) && /transform:\s*none/.test(x.body))]) {
      const s = specificity(r.selector)
      expect(atLeast(s, [0, 3, 0]), r.selector).toBe(true)
    }
    for (const r of killers) expect(atLeast(specificity(r.selector), heroIn), r.selector).toBe(true)
  })

  it('hover/odak kuralları da üç aile için transform:none içerir', () => {
    const none = rules.filter((r) => /transform:\s*none/.test(r.body)).map((r) => r.selector)
    for (const fam of [':root:not([data-motion="full"])', ':root[data-motion="reduced"]', ':root[data-motion="off"]'])
      for (const pseudo of [':hover', ':focus-visible']) expect(none.some((s) => s.includes(fam) && s.includes(pseudo)), `${fam} ${pseudo}`).toBe(true)
  })

  it('giriş en geç bitiş 580 ms: gecikme sınıfları 100/180/260', () => {
    expect(css).toMatch(/\.lm-in \.lm-d1 \{ animation-delay: 100ms; \}/)
    expect(css).toMatch(/\.lm-in \.lm-d2 \{ animation-delay: 180ms; \}/)
    expect(css).toMatch(/\.lm-in \.lm-d3 \{ animation-delay: 260ms; \}/)
  })
})

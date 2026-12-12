import { render } from '@testing-library/react'
import { readFileSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { TabTabMark } from './TabTabMark'
import { M_A1, M_A2, S_A1, S_A2, L_E1, L_E2, L_SHINE } from './logoGeometry'

const svgOf = (props: Parameters<typeof TabTabMark>[0]) => render(<TabTabMark {...props} />).container.querySelector('svg')!
const classes = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/)
const order = (svg: Element) => [...svg.children].filter((c) => c.tagName !== 'defs').map((c) => classes(c)[0])

describe('TabTabMark (spec-0015 AC-1)', () => {
  it.each([[16, 'lm-s'], [24, 'lm-s'], [28, 'lm-s'], [32, 'lm-m'], [40, 'lm-m'], [48, 'lm-l'], [96, 'lm-l']])('size %i -> %s, lm-hero yok', (size, v) => {
    const c = classes(svgOf({ size }))
    expect(c).toContain('logo-mark')
    expect(c).toContain(v)
    expect(c).not.toContain('lm-hero')
  })

  it('hero -> lm-l lm-hero', () => {
    const c = classes(svgOf({ size: 144, hero: true }))
    expect(c).toContain('lm-l')
    expect(c).toContain('lm-hero')
    expect(classes(svgOf({ size: 16, hero: true }))).toContain('lm-l')
  })

  it('lm-s: degrade, opacity, shine/rim/iz yok; dolu çokgen d dizgileri', () => {
    const svg = svgOf({ size: 24 })
    expect(svg.querySelector('linearGradient')).toBeNull()
    expect(svg.outerHTML).not.toMatch(/opacity/)
    for (const c of ['.lm-shine', '.lm-rim', '.lm-e1', '.lm-e2']) expect(svg.querySelector(c)).toBeNull()
    expect(svg.querySelector('.lm-a1')!.getAttribute('d')).toBe(S_A1)
    expect(svg.querySelector('.lm-a2')!.getAttribute('d')).toBe(S_A2)
  })

  it('lm-m: tile degrade var; shine/rim/iz yok', () => {
    const svg = svgOf({ size: 32 })
    expect(svg.querySelectorAll('linearGradient')).toHaveLength(1)
    for (const c of ['.lm-shine', '.lm-rim', '.lm-e1', '.lm-e2']) expect(svg.querySelector(c)).toBeNull()
    expect(svg.querySelector('.lm-a1')!.getAttribute('d')).toBe(M_A1)
    expect(svg.querySelector('.lm-a2')!.getAttribute('d')).toBe(M_A2)
  })

  it('lm-l: çizim sırası tile, shine, rim, e2, e1, a1, a2', () => {
    const svg = svgOf({ size: 96 })
    expect(order(svg)).toEqual(['lm-tile', 'lm-shine', 'lm-rim', 'lm-e2', 'lm-e1', 'lm-a1', 'lm-a2'])
    expect(svg.querySelector('.lm-shine')!.getAttribute('d')).toBe(L_SHINE)
    expect(svg.querySelector('.lm-e1')!.getAttribute('d')).toBe(L_E1)
    expect(svg.querySelector('.lm-e2')!.getAttribute('d')).toBe(L_E2)
  })

  it.each([{ size: 16 }, { size: 32 }, { size: 96 }, { size: 144, hero: true }, { size: 24, busy: true }, { size: 24, animate: true }])('dekoratif: %j', (props) => {
    const svg = svgOf(props)
    expect(svg.getAttribute('aria-hidden')).toBe('true')
    expect(svg.getAttribute('focusable')).toBe('false')
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24')
    expect(svg.getAttribute('width')).toBe(String(props.size))
    expect(svg.getAttribute('height')).toBe(String(props.size))
    expect(svg.querySelector('title,desc')).toBeNull()
    expect(svg.hasAttribute('role')).toBe(false)
    expect(classes(svg)).not.toContain('i')
    expect(svg.querySelector('a,button,input,[tabindex]')).toBeNull()
  })

  it('animate -> lm-in, busy -> lm-busy, varsayılan ikisi de yok; x/y iç içe konum', () => {
    expect(classes(svgOf({ animate: true }))).toContain('lm-in')
    expect(classes(svgOf({ busy: true }))).toContain('lm-busy')
    const d = classes(svgOf({}))
    expect(d).not.toContain('lm-in')
    expect(d).not.toContain('lm-busy')
    const n = svgOf({ size: 144, hero: true, x: 168, y: 208 })
    expect(n.getAttribute('x')).toBe('168')
    expect(n.getAttribute('y')).toBe('208')
  })

  it('aynı sayfada iki işaret: degrade id benzersiz, her url(#id) karşılığı var', () => {
    const { container } = render(
      <>
        <TabTabMark size={96} />
        <TabTabMark size={144} hero />
        <TabTabMark size={32} />
      </>,
    )
    const ids = [...container.querySelectorAll('[id]')].map((e) => e.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.length).toBe(7)
    const refs = [...container.innerHTML.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1]!)
    expect(refs.length).toBeGreaterThan(0)
    for (const r of refs) expect(ids).toContain(r)
  })
})

describe('logo kaynakları (spec-0015 AC-2)', () => {
  const files = ['src/app/TabTabMark.tsx', 'src/app/TabTabLogo.tsx', 'src/app/logoGeometry.ts']
  const forbidden = [/style=/i, /<style/i, /<script/i, /<foreignObject/i, /<use[\s>/]/i, /\son\w+=/i, /dangerouslySetInnerHTML/, /<image/i, /<text/i, /href=/i]

  it('kaynakta yasaklı yapı yok', () => {
    for (const f of files) for (const re of forbidden) expect(readFileSync(f, 'utf8'), `${f} ${re}`).not.toMatch(re)
  })

  it('render çıktısında yasaklı yapı yok (tüm varyantlar, busy, hero)', () => {
    for (const props of [{ size: 16 }, { size: 32 }, { size: 96 }, { size: 144, hero: true, animate: true }, { size: 24, busy: true }]) {
      const out = svgOf(props).outerHTML
      for (const re of forbidden) expect(out, `${JSON.stringify(props)} ${re}`).not.toMatch(re)
    }
  })

  it('sabit renk yok: logo.css ve bileşen kaynağı', () => {
    const colorRe = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/
    const values = [...readFileSync('src/app/logo.css', 'utf8').matchAll(/:\s*([^;{}]*)[;}]/g)].map((m) => m[1]!)
    for (const v of values) expect(v).not.toMatch(colorRe)
    for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toMatch(colorRe)
  })

  it('boyut: bileşenler <= 8 KB, logo.css <= 6 KB', () => {
    expect(statSync(files[0]!).size + statSync(files[1]!).size).toBeLessThanOrEqual(8 * 1024)
    expect(statSync('src/app/logo.css').size).toBeLessThanOrEqual(6 * 1024)
  })
})

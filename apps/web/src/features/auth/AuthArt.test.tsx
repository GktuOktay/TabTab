import { render } from '@testing-library/react'
import { readFileSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { AuthArt } from './AuthArt'

const SRC = 'src/features/auth/AuthArt.tsx'
const CSS = 'src/features/auth/auth.css'
const svgOf = () => render(<AuthArt />).container.innerHTML

describe('AuthArt (spec-0013 AC-2)', () => {
  it('kaynak ve çıktı: satır içi stil, betik, foreignObject, use, olay işleyici, dangerouslySetInnerHTML yok', () => {
    const forbidden = [/style=/i, /<style/i, /<script/i, /<foreignObject/i, /<use[\s>/]/i, /\son\w+=/i, /dangerouslySetInnerHTML/]
    const src = readFileSync(SRC, 'utf8')
    const out = svgOf()
    for (const re of forbidden) {
      expect(src).not.toMatch(re)
      expect(out).not.toMatch(re)
    }
  })

  it('çıktı: image, text, href, url(http yok; svg dekoratif ve odaklanılamaz', () => {
    const out = svgOf()
    for (const re of [/<image/i, /<text/i, /href=/i, /url\(http/i, /<title/i]) expect(out).not.toMatch(re)
    const svg = render(<AuthArt />).container.querySelector('svg')!
    expect(svg.getAttribute('aria-hidden')).toBe('true')
    expect(svg.getAttribute('focusable')).toBe('false')
    expect(svg.getAttribute('class')).toBe('auth-art-svg')
    expect(svg.querySelector('a,button,input,[tabindex]')).toBeNull()
    expect(svg.textContent).toBe('')
  })

  it('art-direction §7 sınıf adlarını içerir', () => {
    const out = svgOf()
    for (const c of ['art-orb', 'art-orb-a', 'art-orb-b', 'art-float', 'art-card', 'art-card-bg', 'art-bar', 'art-bar-info', 'art-bar-teal', 'art-bar-purple', 'art-line', 'art-line-short', 'art-col', 'art-col-bg'])
      expect(out, c).toMatch(new RegExp(`class="[^"]*\\b${c}\\b`))
  })

  it('eski ⇥⇥ motifi yok; merkezde hero işaret (x=168 y=208 144x144, spec-0015 AC-12)', () => {
    const svg = render(<AuthArt />).container.querySelector('svg.auth-art-svg')!
    for (const c of ['art-motif', 'art-tab1', 'art-tab2']) expect(svg.querySelector(`.${c}`), c).toBeNull()
    const hero = svg.querySelector('svg.lm-hero')!
    expect(hero).not.toBeNull()
    expect(hero.getAttribute('class')).toContain('lm-l')
    expect(['x', 'y', 'width', 'height'].map((a) => hero.getAttribute(a))).toEqual(['168', '208', '144', '144'])
    expect(hero.classList.contains('lm-in')).toBe(false)
  })

  it('enter -> hero işaret lm-in alır', () => {
    const svg = render(<AuthArt enter />).container.querySelector('svg.lm-hero')!
    expect(svg.classList.contains('lm-in')).toBe(true)
  })

  it('<= 12 KB; auth.css ve AuthArt özellik değerlerinde sabit renk yok', () => {
    expect(statSync(SRC).size).toBeLessThanOrEqual(12 * 1024)
    const colorRe = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/
    // Özellik değerleri: `:` ile `;`/`}` arası (seçici `#id` değil).
    const values = [...readFileSync(CSS, 'utf8').matchAll(/:\s*([^;{}]*)[;}]/g)].map((m) => m[1]!)
    for (const v of values) expect(v).not.toMatch(colorRe)
    expect(readFileSync(SRC, 'utf8')).not.toMatch(colorRe)
  })
})

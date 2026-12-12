import { readFileSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { FAVICON_TRANSFORM, FAVICON_VIEWBOX, S_A1, S_A2, TILE_RX_RATIO } from './logoGeometry'

const F = 'public/favicon.svg'
const svg = readFileSync(F, 'utf8')
const norm = (h: string) => h.toUpperCase()
const tokens = readFileSync('src/styles/tokens.css', 'utf8')
const tok = (name: string, from: number) => norm(tokens.slice(from).match(new RegExp(`${name}\\s*:\\s*(#[0-9a-fA-F]{6})`))![1]!)
const darkAt = tokens.indexOf(':root[data-theme="dark"]{')

describe('favicon.svg (spec-0015 AC-10)', () => {
  it('<= 2 KB, tek kök svg, geçerli yapı', () => {
    expect(statSync(F).size).toBeLessThanOrEqual(2048)
    expect(svg.trim().startsWith('<svg')).toBe(true)
    expect(svg.trim().endsWith('</svg>')).toBe(true)
    expect(svg.match(/<svg\b/g)).toHaveLength(1)
  })

  it('viewBox, scale(1.3333) ve koyu medya sorgusu aynen', () => {
    expect(svg).toContain(`viewBox="${FAVICON_VIEWBOX}"`)
    expect(svg).toContain(`<g transform="${FAVICON_TRANSFORM}">`)
    expect(FAVICON_TRANSFORM).toBe('scale(1.3333)')
    expect(svg).toMatch(/@media\s*\(prefers-color-scheme:\s*dark\)/)
  })

  it('yasaklı yapı yok', () => {
    for (const re of [/<script/i, /<image/i, /<foreignObject/i, /href=/i, /<animate/i, /<set\b/i]) expect(svg).not.toMatch(re)
  })

  it('iki path d dizgisi lm-s S_A1/S_A2 ile aynı; tile rx = oran x 32', () => {
    const ds = [...svg.matchAll(/<path[^>]*\sd="([^"]+)"/g)].map((m) => m[1])
    expect(ds).toEqual([S_A1, S_A2])
    expect(svg).toMatch(new RegExp(`<rect[^>]*width="32"[^>]*height="32"[^>]*rx="${TILE_RX_RATIO * 32}"`))
  })

  it('hex değerleri token değerleriyle eşit (açık ve koyu blok)', () => {
    const pick = (re: RegExp) => norm(svg.match(re)![1]!)
    const light = { t: pick(/\.t\{fill:(#[0-9a-fA-F]{6})\}/), s: pick(/\.s\{fill:(#[0-9a-fA-F]{6})\}/), f: pick(/\.f\{fill:(#[0-9a-fA-F]{6})\}/) }
    expect(light).toEqual({ t: tok('--logo-a', 0), s: tok('--logo-fg-soft', 0), f: tok('--logo-fg', 0) })
    const media = svg.slice(svg.indexOf('@media'))
    const dark = { t: pick2(media, /\.t\{fill:(#[0-9a-fA-F]{6})\}/), s: pick2(media, /\.s\{fill:(#[0-9a-fA-F]{6})\}/), f: pick2(media, /\.f\{fill:(#[0-9a-fA-F]{6})\}/) }
    expect(dark).toEqual({ t: tok('--logo-a', darkAt), s: tok('--logo-fg-soft', darkAt), f: tok('--logo-fg', darkAt) })
  })

  it('index.html rel=icon aynen', () => {
    expect(readFileSync('index.html', 'utf8')).toContain('<link rel="icon" type="image/svg+xml" href="/favicon.svg"')
  })
})

function pick2(s: string, re: RegExp) {
  return norm(s.match(re)![1]!)
}

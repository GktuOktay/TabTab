import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyPreferences, initPreferences, usePreferences } from './preferences'

const LIGHT = '#0C66E4'
const DARK = '#1D2125'

function meta(): HTMLMetaElement {
  return document.querySelector('meta[name="theme-color"]') as HTMLMetaElement
}

type Listener = () => void
function mockMedia(dark: boolean) {
  const listeners = new Set<Listener>()
  const mql = {
    matches: dark,
    media: '(prefers-color-scheme: dark)',
    addEventListener: (_: string, l: Listener) => listeners.add(l),
    removeEventListener: (_: string, l: Listener) => listeners.delete(l),
  }
  vi.stubGlobal('matchMedia', (q: string) => (q.includes('color-scheme') ? mql : { ...mql, matches: false, media: q }))
  return {
    flip(next: boolean) {
      mql.matches = next
      listeners.forEach((l) => l())
    },
  }
}

describe('theme-color meta (spec-0014 G-5)', () => {
  beforeEach(() => {
    document.head.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.remove())
    const m = document.createElement('meta')
    m.name = 'theme-color'
    m.content = LIGHT
    document.head.appendChild(m)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('AC-5a: dark = #1D2125, light = #0C66E4', () => {
    applyPreferences('dark', 'full')
    expect(meta().content.toUpperCase()).toBe(DARK)
    applyPreferences('light', 'full')
    expect(meta().content.toUpperCase()).toBe(LIGHT)
  })

  it('AC-5b: system + koyu eşleşir -> koyu, açık -> açık', () => {
    mockMedia(true)
    applyPreferences('system', 'full')
    expect(meta().content.toUpperCase()).toBe(DARK)
    mockMedia(false)
    applyPreferences('system', 'full')
    expect(meta().content.toUpperCase()).toBe(LIGHT)
  })

  it('AC-5b: matchMedia tanımsızsa istisna yok', () => {
    vi.stubGlobal('matchMedia', undefined)
    expect(() => applyPreferences('system', 'full')).not.toThrow()
    expect(meta().content.toUpperCase()).toBe(LIGHT)
  })

  it('sistem tercihi değişince system iken günceller, light/dark seçiliyken dokunmaz', () => {
    const media = mockMedia(false)
    usePreferences.setState({ theme: 'system' })
    initPreferences()
    expect(meta().content.toUpperCase()).toBe(LIGHT)
    media.flip(true)
    expect(meta().content.toUpperCase()).toBe(DARK)
    usePreferences.setState({ theme: 'light' })
    applyPreferences('light', 'full')
    media.flip(false)
    media.flip(true)
    expect(meta().content.toUpperCase()).toBe(LIGHT)
  })
})

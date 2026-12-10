import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// Spec 0010 AC-9 (ek): ESLint asıl kapıdır; bu metin taraması çerez verme/silme/okuma noktalarının tek dosyada kaldığını doğrular.
const SRC = join(__dirname, '../../src')
const files = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [] })

describe('çerez noktaları', () => {
  const all = files(SRC).filter((f) => !f.endsWith('auth/session-cookie.ts'))
  it('setCookie/clearCookie yalnız session-cookie.ts içinde', () => {
    for (const f of all) expect(readFileSync(f, 'utf8'), f).not.toMatch(/\.(setCookie|clearCookie)\(/)
  })
  it('COOKIE_NAME kalktı', () => {
    for (const f of all) expect(readFileSync(f, 'utf8'), f).not.toMatch(/COOKIE_NAME/)
  })
  it('request.cookies okunmaz', () => {
    for (const f of all) expect(readFileSync(f, 'utf8'), f).not.toMatch(/\.cookies\b/)
  })
})

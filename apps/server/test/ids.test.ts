import { describe, expect, it } from 'vitest'
import { createUlid } from '../src/ids.js'

describe('ULID', () => {
  it('26 karakter Crockford, aynı ms’de monoton artan, zaman ilerleyince sıralı', () => {
    let ms = 1_763_460_000_000
    const next = createUlid(() => ms)
    const a = next()
    const b = next()
    const c = next()
    expect(a).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
    expect(a < b && b < c).toBe(true)
    ms += 5
    expect(next() > c).toBe(true)
  })
  it('saat geriye giderse bile sıra bozulmaz', () => {
    let ms = 2_000_000_000_000
    const next = createUlid(() => ms)
    const a = next()
    ms -= 1000
    expect(next() > a).toBe(true)
  })
})

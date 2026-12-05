import { describe, expect, it } from 'vitest'
import { AuthStatus } from '../src/index.js'

// 0009 AC-10 (sözleşme): canonicalOrigin isteğe bağlı, yalnız yol içermeyen http(s) origin.
const base = { adminExists: true, setupCodeRequired: false, passkeyLogin: false }

describe('AuthStatus.canonicalOrigin', () => {
  it('alan yokken geçer (ağ kipi)', () => {
    expect(AuthStatus.parse(base)).toEqual(base)
  })
  it.each(['http://localhost:7300', 'https://a.b'])('geçer: %s', (u) => {
    expect(AuthStatus.parse({ ...base, canonicalOrigin: u }).canonicalOrigin).toBe(u)
  })
  it.each(['javascript:x', 'ftp://h', 'http://h/x', 'http://h/', 'http://h?x=1', 'http://h#f', 'localhost:7300', ''])('parse hatası: %j', (u) => {
    expect(AuthStatus.safeParse({ ...base, canonicalOrigin: u }).success).toBe(false)
  })
})

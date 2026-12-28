import { describe, expect, it } from 'vitest'
import { currentAuthority } from '../src/db/async.js'
import { SYSTEM_TEST } from './db/testdb.js'
import { asSystem, later } from './helpers.js'

describe('later / asSystem (senkron ve async servisle aynı biçim)', () => {
  it('senkron ve async değer aynı biçimde beklenir; senkron fırlatma reddedilen söz olur', async () => {
    expect(await later(() => 1)).toBe(1)
    expect(await later(async () => 2)).toBe(2)
    await expect(
      later((): number => {
        throw new Error('senkron')
      }),
    ).rejects.toThrow('senkron')
  })

  it('asSystem test yetkisini verir, yetki await sonrasında da durur, dışarı taşmaz', async () => {
    expect(await asSystem(() => currentAuthority())).toEqual(SYSTEM_TEST)
    expect(
      await asSystem(async () => {
        await new Promise((r) => setImmediate(r))
        return currentAuthority()
      }),
    ).toEqual(SYSTEM_TEST)
    expect(currentAuthority()).toBeNull()
  })
})

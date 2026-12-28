import { afterEach, describe, expect, it, vi } from 'vitest'
import { tempDb } from './testdb.js'

// Bekletmeli `Db` (spec-0031 T6b): `DB_DELAY=on` her komuttan önce bir olay döngüsü turu bekletir. Rapor başlıktaki kipi alıntılar.

const open: Array<() => void> = []
afterEach(() => {
  vi.unstubAllEnvs()
  while (open.length) open.pop()!()
})

/** Komut bitmeden bir olay döngüsü turu döndü mü. */
async function waitsATurn(): Promise<boolean> {
  const t = tempDb()
  open.push(t.cleanup)
  let turned = false
  setImmediate(() => (turned = true))
  await t.adb.get('SELECT 1')
  return turned
}

const on = process.env.DB_DELAY === 'on'

describe(`bekletmeli Db (${on ? 'gecikme açık' : 'gecikme kapalı'})`, () => {
  it('bu koşunun kipi komuta uygulanır', async () => {
    expect(await waitsATurn()).toBe(on)
  })

  it('anahtar yokken gecikme yoktur, `on` iken vardır', async () => {
    vi.stubEnv('DB_DELAY', undefined)
    expect(await waitsATurn()).toBe(false)
    vi.stubEnv('DB_DELAY', 'on')
    expect(await waitsATurn()).toBe(true)
  })

  it('bilinmeyen değer reddedilir', () => {
    vi.stubEnv('DB_DELAY', '1')
    expect(() => tempDb()).toThrow(/DB_DELAY/)
  })
})

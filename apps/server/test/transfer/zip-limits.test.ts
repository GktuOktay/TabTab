import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import { ZipError, ZipReader, ZipWriter } from '../../src/transfer/zip.js'

const dirs: string[] = []
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'tabtab-zip-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('CB-4 ZipWriter / ZipReader sınırları', () => {
  it('yazma hatası (dizin yok) reddedilen söz olarak döner, süreç düşmez', async () => {
    const w = new ZipWriter(join(tmp(), 'yok', 'a.zip'))
    await expect((async () => { await w.addBuffer('a', Buffer.from('x')); await w.close() })()).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('yazma hatası akış ortasında da reddedilir', async () => {
    const w = new ZipWriter(join(tmp(), 'yok', 'a.zip'))
    const src = Readable.from((async function* () {
      for (let i = 0; i < 3; i++) {
        yield Buffer.alloc(1024)
        await new Promise((r) => setTimeout(r, 30))
      }
    })())
    await expect(w.addStream('a', src)).rejects.toBeDefined()
  })

  it('65.535. girdi zip_too_large', async () => {
    const d = tmp()
    const w = new ZipWriter(join(d, 'a.zip'))
    for (let i = 1; i < 65_535; i++) await w.addBuffer(`e${i}`, Buffer.alloc(0), { compress: false })
    await expect(w.addBuffer('son', Buffer.alloc(0), { compress: false })).rejects.toMatchObject({ code: 'zip_too_large' })
    w.abort()
  }, 60_000)

  it('65.534 girdi yazılır ve okunur', async () => {
    const d = tmp()
    const w = new ZipWriter(join(d, 'a.zip'))
    for (let i = 1; i < 65_535; i++) await w.addBuffer(`e${i}`, Buffer.alloc(0), { compress: false })
    await w.close()
    expect((await ZipReader.open(join(d, 'a.zip'))).entries.size).toBe(65_534)
  }, 60_000)

  it('merkezi dizin > 16 MiB: zip_bomb (bellek ayrılmadan)', async () => {
    const d = tmp()
    const cdSize = 16 * 1024 * 1024 + 1
    const e = Buffer.alloc(22)
    e.writeUInt32LE(0x06054b50, 0)
    e.writeUInt16LE(1, 8)
    e.writeUInt16LE(1, 10)
    e.writeUInt32LE(cdSize, 12)
    e.writeUInt32LE(0, 16)
    writeFileSync(join(d, 'b.zip'), Buffer.concat([Buffer.alloc(cdSize), e]))
    await expect(ZipReader.open(join(d, 'b.zip'))).rejects.toMatchObject({ code: 'zip_bomb' })
  })

  it('okunan bayt beklenenden azsa zip_corrupt', async () => {
    const d = tmp()
    const w = new ZipWriter(join(d, 'a.zip'))
    await w.addBuffer('a', Buffer.from('hello world'), { compress: false })
    await w.close()
    const buf = readFileSync(join(d, 'a.zip'))
    const cd = buf.indexOf(Buffer.from([0x50, 0x4b, 1, 2]))
    buf.writeUInt32LE(50, cd + 24) // usize beklenti: 50; gerçek 11
    writeFileSync(join(d, 'c.zip'), buf)
    const r = await ZipReader.open(join(d, 'c.zip'))
    await expect(r.read('a')).rejects.toMatchObject({ code: 'zip_corrupt' })
  })

  it('kesik deflate akışı zip_corrupt', async () => {
    const d = tmp()
    const w = new ZipWriter(join(d, 'a.zip'))
    await w.addBuffer('a', Buffer.from('hello world '.repeat(500)))
    await w.close()
    const buf = readFileSync(join(d, 'a.zip'))
    const cd = buf.indexOf(Buffer.from([0x50, 0x4b, 1, 2]))
    buf.writeUInt32LE(Math.floor(buf.readUInt32LE(cd + 20) / 2), cd + 20) // csize yarıya
    writeFileSync(join(d, 'c.zip'), buf)
    const r = await ZipReader.open(join(d, 'c.zip'))
    await expect(r.read('a')).rejects.toBeInstanceOf(ZipError)
  })
})

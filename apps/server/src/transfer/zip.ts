import { createReadStream, createWriteStream, type WriteStream } from 'node:fs'
import { open } from 'node:fs/promises'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { Readable, Transform } from 'node:stream'
import { crc32, createInflateRaw, deflateRawSync } from 'node:zlib'

// Akışlı zip yazıcı/okuyucu (spec-0008): bağımlılıksız, yalnız bu paket için. Yazıcı veri-tanımlayıcılı (bit 3) tek geçişli girdiler yazar;
// büyük dosyalar `store` (sıkıştırmasız) ve parça parça akar, bellekte tutulmaz. Okuyucu merkezi dizinden rastgele erişir; zip64 yok
// (girdi ve toplam 4 GiB'ın altında olmalı). Girdi adları dışarıda doğrulanır; okuyucu yola dosya çıkarmaz.

const MAX_U32 = 0xffff_ffff
const DOS_DATE = 33 // 1980-01-01: çıktı belirleyicidir
/** Girdi sayısı 0xffff zip64 işaretidir: en çok 65.534 girdi yazılır (65.535. girdi `zip_too_large`). */
export const MAX_ZIP_ENTRIES = 0xffff - 1
/** Okuyucunun belleğe alacağı merkezi dizin sınırı (zip bombası). */
export const MAX_CENTRAL_DIR_BYTES = 16 * 1024 * 1024
export class ZipError extends Error {
  constructor(readonly code: 'zip_corrupt' | 'zip_too_large' | 'zip_entry_missing' | 'zip_bomb', message: string) {
    super(message)
    this.name = 'ZipError'
  }
}

interface CentralEntry {
  name: string
  method: 0 | 8
  crc: number
  csize: number
  usize: number
  offset: number
}

export class ZipWriter {
  private readonly out: WriteStream
  private offset = 0
  private readonly central: Buffer[] = []
  private count = 0
  /** Akışın ilk yazma hatası: sonraki her çağrı bunu reddeder (yakalanmamış 'error' olayı süreci düşürmez). */
  private failure: Error | null = null

  constructor(path: string) {
    this.out = createWriteStream(path, { mode: 0o600 })
    this.out.on('error', (err) => {
      this.failure ??= err
    })
  }

  private async write(buf: Buffer): Promise<void> {
    if (this.failure) throw this.failure
    this.offset += buf.length
    if (this.offset > MAX_U32) throw new ZipError('zip_too_large', 'Paket 4 GiB sınırını aşıyor (zip64 desteklenmez).')
    if (!this.out.write(buf)) await once(this.out, 'drain') // 'error' olursa söz reddedilir
    if (this.failure) throw this.failure
  }

  private assertRoom(): void {
    if (this.count >= MAX_ZIP_ENTRIES) throw new ZipError('zip_too_large', 'Pakette en çok 65.534 girdi olabilir (zip64 desteklenmez).')
  }

  private header(name: Buffer, method: number): Buffer {
    const h = Buffer.alloc(30)
    h.writeUInt32LE(0x04034b50, 0)
    h.writeUInt16LE(20, 4)
    h.writeUInt16LE(0x0808, 6) // UTF-8 ad + veri tanımlayıcı
    h.writeUInt16LE(method, 8)
    h.writeUInt16LE(DOS_DATE, 12)
    h.writeUInt16LE(name.length, 26)
    return Buffer.concat([h, name])
  }

  private async finishEntry(name: Buffer, offset: number, method: 0 | 8, crc: number, csize: number, usize: number): Promise<void> {
    const d = Buffer.alloc(16)
    d.writeUInt32LE(0x08074b50, 0)
    d.writeUInt32LE(crc >>> 0, 4)
    d.writeUInt32LE(csize, 8)
    d.writeUInt32LE(usize, 12)
    await this.write(d)
    const c = Buffer.alloc(46)
    c.writeUInt32LE(0x02014b50, 0)
    c.writeUInt16LE(20, 4)
    c.writeUInt16LE(20, 6)
    c.writeUInt16LE(0x0808, 8)
    c.writeUInt16LE(method, 10)
    c.writeUInt16LE(DOS_DATE, 14)
    c.writeUInt32LE(crc >>> 0, 16)
    c.writeUInt32LE(csize, 20)
    c.writeUInt32LE(usize, 24)
    c.writeUInt16LE(name.length, 28)
    c.writeUInt32LE(offset, 42)
    this.central.push(c, name)
    this.count++
  }

  /** Bellekteki veriyi ekler (deflate); özet ve boyut döner (manifest için). */
  async addBuffer(path: string, data: Buffer, opts: { compress?: boolean } = {}): Promise<{ sha256: string; size: number }> {
    this.assertRoom()
    const name = Buffer.from(path, 'utf8')
    const offset = this.offset
    const method = opts.compress === false ? 0 : 8
    const body = method === 8 ? deflateRawSync(data) : data
    await this.write(this.header(name, method))
    await this.write(body)
    await this.finishEntry(name, offset, method, crc32(data), body.length, data.length)
    return { sha256: createHash('sha256').update(data).digest('hex'), size: data.length }
  }

  /** Akıştan ekler (store): bellekte tutmaz; özet ve boyut akarken hesaplanır. */
  async addStream(path: string, src: Readable, onChunk?: (bytes: number) => void): Promise<{ sha256: string; size: number }> {
    this.assertRoom()
    const name = Buffer.from(path, 'utf8')
    const offset = this.offset
    await this.write(this.header(name, 0))
    const hash = createHash('sha256')
    let crc = 0
    let size = 0
    for await (const chunk of src as AsyncIterable<Buffer>) {
      crc = crc32(chunk, crc)
      hash.update(chunk)
      size += chunk.length
      onChunk?.(chunk.length)
      await this.write(chunk)
    }
    await this.finishEntry(name, offset, 0, crc, size, size)
    return { sha256: hash.digest('hex'), size }
  }

  async close(): Promise<void> {
    const cd = Buffer.concat(this.central)
    const cdOffset = this.offset
    await this.write(cd)
    const e = Buffer.alloc(22)
    e.writeUInt32LE(0x06054b50, 0)
    e.writeUInt16LE(Math.min(this.count, 0xffff), 8)
    e.writeUInt16LE(Math.min(this.count, 0xffff), 10)
    e.writeUInt32LE(cd.length, 12)
    e.writeUInt32LE(cdOffset, 16)
    await this.write(e)
    this.out.end()
    await once(this.out, 'finish')
    if (this.failure) throw this.failure
  }

  abort(): void {
    this.out.destroy()
  }
}

export class ZipReader {
  private constructor(
    private readonly path: string,
    readonly entries: ReadonlyMap<string, CentralEntry>,
  ) {}

  static async open(path: string, limits: { maxEntries?: number } = {}): Promise<ZipReader> {
    const fh = await open(path, 'r')
    try {
      const size = (await fh.stat()).size
      if (size < 22) throw new ZipError('zip_corrupt', 'Dosya bir taşıma paketi (zip) değil.')
      const tailLen = Math.min(size, 22 + 0xffff)
      const tail = Buffer.alloc(tailLen)
      await fh.read(tail, 0, tailLen, size - tailLen)
      let eocd = -1
      for (let i = tailLen - 22; i >= 0; i--) {
        if (tail.readUInt32LE(i) === 0x06054b50) {
          eocd = i
          break
        }
      }
      if (eocd < 0) throw new ZipError('zip_corrupt', 'Zip merkezi dizini bulunamadı; dosya bozuk ya da şifreli olabilir.')
      const total = tail.readUInt16LE(eocd + 10)
      const cdSize = tail.readUInt32LE(eocd + 12)
      const cdOffset = tail.readUInt32LE(eocd + 16)
      if (total === 0xffff || cdSize === MAX_U32 || cdOffset === MAX_U32) throw new ZipError('zip_corrupt', 'Zip64 desteklenmez.')
      if (total > (limits.maxEntries ?? 500_000)) throw new ZipError('zip_bomb', 'Pakette çok fazla girdi var.')
      if (cdSize > MAX_CENTRAL_DIR_BYTES) throw new ZipError('zip_bomb', 'Zip merkezi dizini çok büyük.')
      if (cdOffset + cdSize > size) throw new ZipError('zip_corrupt', 'Zip merkezi dizini dosya dışında.')
      const cd = Buffer.alloc(cdSize)
      const got = (await fh.read(cd, 0, cdSize, cdOffset)).bytesRead
      if (got !== cdSize) throw new ZipError('zip_corrupt', 'Zip merkezi dizini eksik okundu.')
      const entries = new Map<string, CentralEntry>()
      let p = 0
      for (let i = 0; i < total; i++) {
        if (p + 46 > cd.length || cd.readUInt32LE(p) !== 0x02014b50) throw new ZipError('zip_corrupt', 'Zip merkezi dizini bozuk.')
        const method = cd.readUInt16LE(p + 10)
        if (method !== 0 && method !== 8) throw new ZipError('zip_corrupt', `Desteklenmeyen sıkıştırma yöntemi: ${method}`)
        const nameLen = cd.readUInt16LE(p + 28)
        const extraLen = cd.readUInt16LE(p + 30)
        const commentLen = cd.readUInt16LE(p + 32)
        const name = cd.subarray(p + 46, p + 46 + nameLen).toString('utf8')
        const entry: CentralEntry = { name, method, crc: cd.readUInt32LE(p + 16), csize: cd.readUInt32LE(p + 20), usize: cd.readUInt32LE(p + 24), offset: cd.readUInt32LE(p + 42) }
        if (entries.has(name)) throw new ZipError('zip_corrupt', `Yinelenen girdi: ${name}`)
        entries.set(name, entry)
        p += 46 + nameLen + extraLen + commentLen
      }
      return new ZipReader(path, entries)
    } finally {
      await fh.close()
    }
  }

  private async dataStart(e: CentralEntry): Promise<number> {
    const fh = await open(this.path, 'r')
    try {
      const h = Buffer.alloc(30)
      await fh.read(h, 0, 30, e.offset)
      if (h.readUInt32LE(0) !== 0x04034b50) throw new ZipError('zip_corrupt', `Yerel başlık bozuk: ${e.name}`)
      return e.offset + 30 + h.readUInt16LE(26) + h.readUInt16LE(28)
    } finally {
      await fh.close()
    }
  }

  has(name: string): boolean {
    return this.entries.has(name)
  }

  /** Açılmış içeriğin akışı; çözülen bayt bildirilen boyutu aşarsa (zip bombası) ya da CRC tutmazsa hata verir. */
  async stream(name: string): Promise<Readable> {
    const e = this.entries.get(name)
    if (!e) throw new ZipError('zip_entry_missing', `Pakette girdi yok: ${name}`)
    const start = await this.dataStart(e)
    const raw: Readable = e.csize === 0 ? Readable.from([]) : createReadStream(this.path, { start, end: start + e.csize - 1 })
    let seen = 0
    let crc = 0
    const guard = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        seen += chunk.length
        crc = crc32(chunk, crc)
        if (seen > e.usize) return cb(new ZipError('zip_bomb', `Girdi bildirilenden büyük: ${name}`))
        cb(null, chunk)
      },
      flush(cb) {
        if (seen !== e.usize) return cb(new ZipError('zip_corrupt', `Girdi boyutu tutmuyor: ${name}`))
        if ((crc >>> 0) !== e.crc) return cb(new ZipError('zip_corrupt', `Girdi CRC'si tutmuyor: ${name}`))
        cb()
      },
    })
    raw.on('error', (err) => guard.destroy(err))
    if (e.method === 8) {
      const inf = createInflateRaw()
      inf.on('error', (err) => guard.destroy(new ZipError('zip_corrupt', `Girdi sıkıştırması bozuk: ${name} (${err.message})`)))
      return raw.pipe(inf).pipe(guard)
    }
    return raw.pipe(guard)
  }

  /** Küçük girdiyi belleğe okur (`max` bayt üstü reddedilir). */
  async read(name: string, max = 512 * 1024 * 1024): Promise<Buffer> {
    const e = this.entries.get(name)
    if (!e) throw new ZipError('zip_entry_missing', `Pakette girdi yok: ${name}`)
    if (e.usize > max) throw new ZipError('zip_bomb', `Girdi çok büyük: ${name}`)
    const parts: Buffer[] = []
    for await (const c of await this.stream(name)) parts.push(c as Buffer)
    return Buffer.concat(parts)
  }

  /** Girdi içeriğinin sha256'sı (akarak). */
  async sha256(name: string): Promise<string> {
    const h = createHash('sha256')
    for await (const c of await this.stream(name)) h.update(c as Buffer)
    return h.digest('hex')
  }
}

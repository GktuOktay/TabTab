import { gunzipSync, gzipSync } from 'node:zlib'

// Proje dışa aktarma arşivi: gzip'li ustar (tar). Bağımlılıksız, yalnız bu uygulamanın ürettiği düz biçimi yazar/okur:
// düzenli dosya girdileri, ≤100 karakterlik ad (uzun ad/pax yok), dizin/bağ/aygıt girdisi yok. Okuyucu katıdır:
// ad listesi beyaz listeyle sınırlıdır (yol aşımı mümkün değildir), boyutlar ve girdi sayısı üst sınırlıdır.

export const LIMITS = {
  /** Açılmış toplam bayt (gzip bombası savunması: `maxOutputLength`). */
  totalBytes: 512 * 1024 * 1024,
  /** Tek JSON girdisi. */
  jsonBytes: 64 * 1024 * 1024,
  /** Tek dosya blobu (ek 10 MB + pay). */
  fileBytes: 11 * 1024 * 1024,
  entries: 50_000,
} as const

export class ArchiveError extends Error {
  constructor(
    readonly code: 'bad_archive' | 'path_rejected' | 'too_large' | 'bad_manifest' | 'hash_mismatch' | 'schema_newer' | 'unsupported_version' | 'bad_data' | 'code_taken' | 'not_found',
    message: string,
  ) {
    super(message)
    this.name = 'ArchiveError'
  }
}

/** İzinli girdi adları: yalnız bunlar yazılır ve okunur. */
const NAME_RE = /^(?:manifest\.json|identities\.json|audit-history\.json|data\/[a-z_]{1,40}\.json|files\/[0-9a-f]{64})$/

export const isAllowedName = (n: string): boolean => NAME_RE.test(n)

const BLOCK = 512

function octal(n: number, width: number): string {
  return n.toString(8).padStart(width - 1, '0') + '\0'
}

function header(name: string, size: number, mtime: number): Buffer {
  const h = Buffer.alloc(BLOCK, 0)
  h.write(name, 0, 'utf8')
  h.write(octal(0o644, 8), 100, 'ascii')
  h.write(octal(0, 8), 108, 'ascii')
  h.write(octal(0, 8), 116, 'ascii')
  h.write(octal(size, 12), 124, 'ascii')
  h.write(octal(mtime, 12), 136, 'ascii')
  h.write('        ', 148, 'ascii')
  h.write('0', 156, 'ascii')
  h.write('ustar\0', 257, 'ascii')
  h.write('00', 263, 'ascii')
  let sum = 0
  for (const b of h) sum += b
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'ascii')
  return h
}

export function packArchive(entries: ReadonlyArray<{ name: string; data: Buffer }>, mtimeSec = 0): Buffer {
  const parts: Buffer[] = []
  for (const e of entries) {
    if (!isAllowedName(e.name)) throw new ArchiveError('path_rejected', `girdi adı izinli değil: ${e.name}`)
    parts.push(header(e.name, e.data.length, mtimeSec), e.data)
    const pad = (BLOCK - (e.data.length % BLOCK)) % BLOCK
    if (pad) parts.push(Buffer.alloc(pad, 0))
  }
  parts.push(Buffer.alloc(BLOCK * 2, 0))
  return gzipSync(Buffer.concat(parts), { level: 6 })
}

const cstr = (b: Buffer, from: number, len: number): string => {
  const s = b.subarray(from, from + len)
  const z = s.indexOf(0)
  return s.subarray(0, z === -1 ? len : z).toString('utf8')
}

export function unpackArchive(gz: Buffer, limits: { totalBytes: number; jsonBytes: number; fileBytes: number } = LIMITS): Map<string, Buffer> {
  let tar: Buffer
  try {
    tar = gunzipSync(gz, { maxOutputLength: limits.totalBytes })
  } catch (e) {
    const msg = e instanceof Error ? e.message : ''
    if (/larger than|maxOutputLength|ERR_BUFFER_TOO_LARGE/i.test(msg) || (e as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw new ArchiveError('too_large', 'Arşiv açılınca izin verilen boyutu aşıyor.')
    throw new ArchiveError('bad_archive', 'Arşiv gzip olarak açılamadı.')
  }
  const out = new Map<string, Buffer>()
  let off = 0
  while (off + BLOCK <= tar.length) {
    const h = tar.subarray(off, off + BLOCK)
    if (h.every((b) => b === 0)) return out
    const name = cstr(h, 0, 100)
    const prefix = cstr(h, 345, 155)
    const type = String.fromCharCode(h[156] === 0 ? 0x30 : h[156]!)
    if (prefix !== '') throw new ArchiveError('path_rejected', 'Önekli (uzun) girdi adı kabul edilmez.')
    if (type !== '0') throw new ArchiveError('path_rejected', `Girdi türü kabul edilmez: ${JSON.stringify(type)}`)
    if (!isAllowedName(name)) throw new ArchiveError('path_rejected', `Girdi adı kabul edilmez: ${JSON.stringify(name.slice(0, 80))}`)
    if (out.has(name)) throw new ArchiveError('bad_archive', `Yinelenen girdi: ${name}`)
    const sizeStr = cstr(h, 124, 12).trim()
    if (!/^[0-7]{1,11}$/.test(sizeStr)) throw new ArchiveError('bad_archive', 'Girdi boyutu okunamadı.')
    const size = parseInt(sizeStr, 8)
    const max = name.startsWith('files/') ? limits.fileBytes : limits.jsonBytes
    if (size > max) throw new ArchiveError('too_large', `Girdi çok büyük: ${name}`)
    const chk = parseInt(cstr(h, 148, 8).trim() || 'x', 8)
    let sum = 0
    for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : h[i]!
    if (chk !== sum) throw new ArchiveError('bad_archive', 'Başlık sağlama toplamı hatalı.')
    off += BLOCK
    if (off + size > tar.length) throw new ArchiveError('bad_archive', 'Arşiv kesik.')
    out.set(name, Buffer.from(tar.subarray(off, off + size)))
    if (out.size > LIMITS.entries) throw new ArchiveError('too_large', 'Çok fazla girdi.')
    off += Math.ceil(size / BLOCK) * BLOCK
  }
  throw new ArchiveError('bad_archive', 'Arşiv sonu işareti yok.')
}

import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto'
import { open } from 'node:fs/promises'
import { assertOutsideTx } from '../db/async.js'

// Taşıma paketi şifrelemesi (spec-0008 §6). `age-encryption` bağımlılığı eklenmedi; Node `crypto` ile belgelenmiş bir zarf kullanılır:
//   scrypt (N=2^15, r=8, p=1, 16 bayt tuz) → 256 bit anahtar; AES-256-GCM, 64 KiB'lık parçalar.
//   Dosya: "TABTABENC1\n"(11) | logN(1) | r(1) | p(1) | tuz(16) | nonceÖneki(8) | { uzunluk(4,BE) | şifreli+etiket(16) }…
//   Parça nonce'u = önek(8) | sayaç(4,BE); AAD = başlık(38 bayt) | sonSon(1 bayt: 1 son parça). Son parça işaretlidir: kesilmiş dosya reddedilir.
// Yanlış parola ilk parçanın etiketini bozar (`wrong_passphrase`). Parola NFKC'ye normalleştirilir.

export const MAGIC = Buffer.from('TABTABENC1\n', 'latin1')
const HEADER_LEN = MAGIC.length + 3 + 16 + 8
const CHUNK = 64 * 1024
const TAG = 16
const KDF = { logN: 15, r: 8, p: 1 } as const
const MIN_LOGN = 14
const MAX_LOGN = 20

export class SealError extends Error {
  constructor(
    readonly code: 'wrong_passphrase' | 'not_encrypted' | 'corrupt',
    message: string,
  ) {
    super(message)
    this.name = 'SealError'
  }
}

const deriveKey = (passphrase: string, salt: Buffer, logN: number, r: number, p: number): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    assertOutsideTx('scrypt')
    const N = 2 ** logN
    scrypt(passphrase.normalize('NFKC'), salt, 32, { N, r, p, maxmem: 256 * N * r + 4 * 1024 * 1024 }, (err, key) => (err ? reject(err) : resolve(key)))
  })

const nonceOf = (prefix: Buffer, counter: number): Buffer => {
  const n = Buffer.alloc(12)
  prefix.copy(n, 0)
  n.writeUInt32BE(counter, 8)
  return n
}

export async function isEncrypted(path: string): Promise<boolean> {
  const fh = await open(path, 'r')
  try {
    const b = Buffer.alloc(MAGIC.length)
    const { bytesRead } = await fh.read(b, 0, b.length, 0)
    return bytesRead === MAGIC.length && b.equals(MAGIC)
  } finally {
    await fh.close()
  }
}

export async function encryptFile(src: string, dst: string, passphrase: string): Promise<void> {
  assertOutsideTx('encryptFile')
  const salt = randomBytes(16)
  const prefix = randomBytes(8)
  const key = await deriveKey(passphrase, salt, KDF.logN, KDF.r, KDF.p)
  const header = Buffer.concat([MAGIC, Buffer.from([KDF.logN, KDF.r, KDF.p]), salt, prefix])
  const inp = await open(src, 'r')
  const out = await open(dst, 'w', 0o600)
  try {
    await out.write(header)
    const size = (await inp.stat()).size
    let pos = 0
    let counter = 0
    const buf = Buffer.alloc(CHUNK)
    for (let last = false; !last; ) {
      const { bytesRead } = await inp.read(buf, 0, CHUNK, pos)
      pos += bytesRead
      last = pos >= size
      const c = createCipheriv('aes-256-gcm', key, nonceOf(prefix, counter++))
      c.setAAD(Buffer.concat([header, Buffer.from([last ? 1 : 0])]))
      const body = Buffer.concat([c.update(buf.subarray(0, bytesRead)), c.final(), c.getAuthTag()])
      const len = Buffer.alloc(4)
      len.writeUInt32BE(body.length)
      await out.write(Buffer.concat([len, body]))
    }
  } finally {
    await inp.close()
    await out.close()
  }
}

export async function decryptFile(src: string, dst: string, passphrase: string): Promise<void> {
  assertOutsideTx('decryptFile')
  const inp = await open(src, 'r')
  let out: Awaited<ReturnType<typeof open>> | null = null
  try {
    const header = Buffer.alloc(HEADER_LEN)
    const { bytesRead } = await inp.read(header, 0, HEADER_LEN, 0)
    if (bytesRead < HEADER_LEN || !header.subarray(0, MAGIC.length).equals(MAGIC)) throw new SealError('not_encrypted', 'Dosya şifreli bir taşıma paketi değil.')
    const logN = header[MAGIC.length]!
    const r = header[MAGIC.length + 1]!
    const p = header[MAGIC.length + 2]!
    if (logN < MIN_LOGN || logN > MAX_LOGN || r < 1 || r > 16 || p < 1 || p > 4) throw new SealError('corrupt', 'Şifreleme başlığı geçersiz.')
    const salt = header.subarray(MAGIC.length + 3, MAGIC.length + 19)
    const prefix = header.subarray(MAGIC.length + 19, HEADER_LEN)
    const key = await deriveKey(passphrase, salt, logN, r, p)
    const size = (await inp.stat()).size
    out = await open(dst, 'w', 0o600)
    let pos = HEADER_LEN
    let counter = 0
    let sawLast = false
    while (pos < size) {
      const lenBuf = Buffer.alloc(4)
      const lr = await inp.read(lenBuf, 0, 4, pos)
      if (lr.bytesRead < 4) throw new SealError('corrupt', 'Şifreli dosya kesilmiş.')
      const len = lenBuf.readUInt32BE()
      if (len < TAG || len > CHUNK + TAG) throw new SealError('corrupt', 'Şifreli dosya bozuk (parça boyutu).')
      const body = Buffer.alloc(len)
      const br = await inp.read(body, 0, len, pos + 4)
      if (br.bytesRead < len) throw new SealError('corrupt', 'Şifreli dosya kesilmiş.')
      pos += 4 + len
      const last = pos >= size
      const d = createDecipheriv('aes-256-gcm', key, nonceOf(prefix, counter))
      d.setAAD(Buffer.concat([header, Buffer.from([last ? 1 : 0])]))
      d.setAuthTag(body.subarray(len - TAG))
      let plain: Buffer
      try {
        plain = Buffer.concat([d.update(body.subarray(0, len - TAG)), d.final()])
      } catch {
        throw new SealError(counter === 0 ? 'wrong_passphrase' : 'corrupt', counter === 0 ? 'Parola yanlış (ya da dosya bozuk).' : 'Şifreli dosya bozulmuş ya da kesilmiş.')
      }
      await out.write(plain)
      counter++
      sawLast = last
    }
    if (!sawLast) throw new SealError('corrupt', 'Şifreli dosya kesilmiş.')
  } finally {
    await inp.close()
    await out?.close()
  }
}

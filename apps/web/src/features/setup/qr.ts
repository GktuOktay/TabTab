// Küçük QR kodu üretici (bağımlılıksız): bayt kipi, hata düzeltme M, sürüm 1-10 (en çok ~210 bayt). Telefon CA adresi için yeter.
// Algoritma ISO/IEC 18004; yapı Nayuki "QR Code generator" ile aynı adımları izler.

const ECC_PER_BLOCK_M = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26]
const BLOCKS_M = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5]
const MAX_VERSION = 10

const bit = (x: number, i: number): boolean => ((x >>> i) & 1) !== 0

function rawModules(ver: number): number {
  let r = (16 * ver + 128) * ver + 64
  if (ver >= 2) {
    const n = Math.floor(ver / 7) + 2
    r -= (25 * n - 10) * n - 55
    if (ver >= 7) r -= 36
  }
  return r
}
const dataCodewords = (ver: number): number => Math.floor(rawModules(ver) / 8) - ECC_PER_BLOCK_M[ver]! * BLOCKS_M[ver]!

function alignPositions(ver: number): number[] {
  if (ver === 1) return []
  const n = Math.floor(ver / 7) + 2
  const size = ver * 4 + 17
  const step = Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2
  const out = [6]
  for (let pos = size - 7; out.length < n; pos -= step) out.splice(1, 0, pos)
  return out
}

function gfMul(x: number, y: number): number {
  let z = 0
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d)
    z ^= ((y >>> i) & 1) * x
  }
  return z & 0xff
}

function rsDivisor(degree: number): number[] {
  const out = new Array<number>(degree).fill(0)
  out[degree - 1] = 1
  let root = 1
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      out[j] = gfMul(out[j]!, root)
      if (j + 1 < degree) out[j]! ^= out[j + 1]!
    }
    root = gfMul(root, 0x02)
  }
  return out
}

function rsRemainder(data: number[], divisor: number[]): number[] {
  const result = new Array<number>(divisor.length).fill(0)
  for (const b of data) {
    const factor = b ^ result.shift()!
    result.push(0)
    divisor.forEach((coef, i) => {
      result[i]! ^= gfMul(coef, factor)
    })
  }
  return result
}

function interleave(data: number[], ver: number): number[] {
  const numBlocks = BLOCKS_M[ver]!
  const eccLen = ECC_PER_BLOCK_M[ver]!
  const raw = Math.floor(rawModules(ver) / 8)
  const numShort = numBlocks - (raw % numBlocks)
  const shortLen = Math.floor(raw / numBlocks)
  const blocks: number[][] = []
  const div = rsDivisor(eccLen)
  for (let i = 0, k = 0; i < numBlocks; i++) {
    const dat = data.slice(k, k + shortLen - eccLen + (i < numShort ? 0 : 1))
    k += dat.length
    const ecc = rsRemainder(dat, div)
    if (i < numShort) dat.push(0)
    blocks.push(dat.concat(ecc))
  }
  const out: number[] = []
  for (let i = 0; i < blocks[0]!.length; i++) {
    blocks.forEach((b, j) => {
      if (i !== shortLen - eccLen || j >= numShort) out.push(b[i]!)
    })
  }
  return out
}

const MASKS: Array<(x: number, y: number) => boolean> = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => ((((x * y) % 2) + ((x * y) % 3)) % 2) === 0,
  (x, y) => ((((x + y) % 2) + ((x * y) % 3)) % 2) === 0,
]

/** Basit ceza: aynı renkte 5+ ardışık modül ve 2x2 blok (yeterli; her maske geçerli bir QR üretir). */
function penalty(m: boolean[][]): number {
  const n = m.length
  let p = 0
  for (let a = 0; a < n; a++) {
    for (const horiz of [true, false]) {
      let run = 1
      for (let b = 1; b < n; b++) {
        const cur = horiz ? m[a]![b]! : m[b]![a]!
        const prev = horiz ? m[a]![b - 1]! : m[b - 1]![a]!
        if (cur === prev) {
          run++
          if (run === 5) p += 3
          else if (run > 5) p++
        } else run = 1
      }
    }
  }
  for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) if (m[y]![x] === m[y]![x + 1] && m[y]![x] === m[y + 1]![x] && m[y]![x] === m[y + 1]![x + 1]) p += 3
  return p
}

/** Metni QR matrisine çevirir (true = koyu). Çok uzunsa `null`. */
export function encodeQr(text: string): boolean[][] | null {
  const bytes = [...new TextEncoder().encode(text)]
  let ver = 1
  const need = (v: number): number => 4 + (v >= 10 ? 16 : 8) + bytes.length * 8
  while (ver <= MAX_VERSION && need(ver) > dataCodewords(ver) * 8) ver++
  if (ver > MAX_VERSION) return null

  const bits: number[] = []
  const push = (val: number, len: number): void => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1)
  }
  push(0b0100, 4)
  push(bytes.length, ver >= 10 ? 16 : 8)
  for (const b of bytes) push(b, 8)
  const cap = dataCodewords(ver) * 8
  push(0, Math.min(4, cap - bits.length))
  push(0, (8 - (bits.length % 8)) % 8)
  for (let pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11) push(pad, 8)
  const data: number[] = []
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2))
  const codewords = interleave(data, ver)

  const size = ver * 4 + 17
  const mod: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false))
  const fn: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false))
  const setFn = (x: number, y: number, dark: boolean): void => {
    mod[y]![x] = dark
    fn[y]![x] = true
  }
  for (let i = 0; i < size; i++) {
    setFn(6, i, i % 2 === 0)
    setFn(i, 6, i % 2 === 0)
  }
  const finder = (cx: number, cy: number): void => {
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy))
        const x = cx + dx
        const y = cy + dy
        if (x >= 0 && x < size && y >= 0 && y < size) setFn(x, y, d !== 2 && d !== 4)
      }
  }
  finder(3, 3)
  finder(size - 4, 3)
  finder(3, size - 4)
  const ap = alignPositions(ver)
  ap.forEach((cy, i) =>
    ap.forEach((cx, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === ap.length - 1) || (i === ap.length - 1 && j === 0)) return
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) setFn(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
    }),
  )
  const formatBits = (mask: number): void => {
    const d = (0 << 3) | mask // hata düzeltme M = 00
    let rem = d
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537)
    const b = ((d << 10) | rem) ^ 0x5412
    for (let i = 0; i <= 5; i++) setFn(8, i, bit(b, i))
    setFn(8, 7, bit(b, 6))
    setFn(8, 8, bit(b, 7))
    setFn(7, 8, bit(b, 8))
    for (let i = 9; i < 15; i++) setFn(14 - i, 8, bit(b, i))
    for (let i = 0; i < 8; i++) setFn(size - 1 - i, 8, bit(b, i))
    for (let i = 8; i < 15; i++) setFn(8, size - 15 + i, bit(b, i))
    setFn(8, size - 8, true)
  }
  formatBits(0) // alanları ayır (maske seçilince yeniden yazılır)
  if (ver >= 7) {
    let rem = ver
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25)
    const b = (ver << 12) | rem
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + (i % 3)
      const c = Math.floor(i / 3)
      setFn(a, c, bit(b, i))
      setFn(c, a, bit(b, i))
    }
  }
  // veri modülleri (zikzak)
  let k = 0
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let vert = 0; vert < size; vert++)
      for (let j = 0; j < 2; j++) {
        const x = right - j
        const upward = ((right + 1) & 2) === 0
        const y = upward ? size - 1 - vert : vert
        if (!fn[y]![x] && k < codewords.length * 8) {
          mod[y]![x] = bit(codewords[k >>> 3]!, 7 - (k & 7))
          k++
        }
      }
  }
  // en iyi maske
  let best = 0
  let bestScore = Infinity
  let bestMods: boolean[][] = mod
  for (let m = 0; m < 8; m++) {
    const t = mod.map((row, y) => row.map((v, x) => (fn[y]![x] ? v : v !== MASKS[m]!(x, y))))
    const s = penalty(t)
    if (s < bestScore) {
      bestScore = s
      best = m
      bestMods = t
    }
  }
  // biçim bitlerini seçilen maskeyle yaz (işlev modülleri maskelenmez)
  const out = bestMods.map((r) => r.slice())
  const w = (x: number, y: number, v: boolean): void => {
    out[y]![x] = v
  }
  {
    const d = best
    let rem = d
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537)
    const b = ((d << 10) | rem) ^ 0x5412
    for (let i = 0; i <= 5; i++) w(8, i, bit(b, i))
    w(8, 7, bit(b, 6))
    w(8, 8, bit(b, 7))
    w(7, 8, bit(b, 8))
    for (let i = 9; i < 15; i++) w(14 - i, 8, bit(b, i))
    for (let i = 0; i < 8; i++) w(size - 1 - i, 8, bit(b, i))
    for (let i = 8; i < 15; i++) w(8, size - 15 + i, bit(b, i))
    w(8, size - 8, true)
  }
  return out
}

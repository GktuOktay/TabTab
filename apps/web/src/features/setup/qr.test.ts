import { describe, expect, it } from 'vitest'
import { encodeQr } from './qr'

// Bağımsız çözücü (yalnız test): biçim bitlerini okur, maskeyi kaldırır, zikzak sırayla kod sözcüklerini toplar, blokları ayırır,
// her bloğun Reed-Solomon sendromunu doğrular (kalan 0) ve bayt kipi veriyi geri okur. Üretici ile ortak kod yoktur (tablolar spec'ten).

const ECC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26]
const BLK = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5]
const MASK = [
  (x: number, y: number) => (x + y) % 2 === 0,
  (_x: number, y: number) => y % 2 === 0,
  (x: number) => x % 3 === 0,
  (x: number, y: number) => (x + y) % 3 === 0,
  (x: number, y: number) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x: number, y: number) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x: number, y: number) => ((((x * y) % 2) + ((x * y) % 3)) % 2) === 0,
  (x: number, y: number) => ((((x + y) % 2) + ((x * y) % 3)) % 2) === 0,
]

const EXP = new Array<number>(512)
const LOG = new Array<number>(256)
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x
  LOG[x] = i
  x <<= 1
  if (x & 0x100) x ^= 0x11d
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]!
const mul = (a: number, b: number) => (a === 0 || b === 0 ? 0 : EXP[LOG[a]! + LOG[b]!]!)

function decode(m: boolean[][]): { text: string; mask: number } {
  const n = m.length
  const ver = (n - 17) / 4
  let fb = 0
  const bitAt = (i: number, v: boolean) => (fb |= v ? 1 << i : 0)
  for (let i = 0; i <= 5; i++) bitAt(i, m[i]![8]!)
  bitAt(6, m[7]![8]!)
  bitAt(7, m[8]![8]!)
  bitAt(8, m[8]![7]!)
  for (let i = 9; i < 15; i++) bitAt(i, m[8]![14 - i]!)
  const f = fb ^ 0x5412
  expect(f >> 13).toBe(0) // hata düzeltme M
  const mask = (f >> 10) & 7
  // işlev modülleri
  const align: number[] = []
  if (ver >= 2) {
    const cnt = Math.floor(ver / 7) + 2
    const step = Math.ceil((ver * 4 + 4) / (cnt * 2 - 2)) * 2
    align.push(6)
    const rest: number[] = []
    for (let p = n - 7, k = 1; k < cnt; p -= step, k++) rest.unshift(p)
    align.push(...rest)
  }
  const isFn = (x: number, y: number): boolean => {
    if ((x <= 8 && y <= 8) || (x >= n - 8 && y <= 8) || (x <= 8 && y >= n - 8)) return true
    if (x === 6 || y === 6) return true
    if (ver >= 7 && ((x >= n - 11 && x <= n - 9 && y < 6) || (y >= n - 11 && y <= n - 9 && x < 6))) return true
    for (const cy of align)
      for (const cx of align) {
        const last = align.length - 1
        const skip = (cx === 6 && cy === 6) || (cx === 6 && cy === align[last]) || (cx === align[last] && cy === 6)
        if (!skip && Math.abs(x - cx) <= 2 && Math.abs(y - cy) <= 2) return true
      }
    return false
  }
  const bits: number[] = []
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let vert = 0; vert < n; vert++)
      for (let j = 0; j < 2; j++) {
        const x = right - j
        const y = ((right + 1) & 2) === 0 ? n - 1 - vert : vert
        if (!isFn(x, y)) bits.push(m[y]![x]! !== MASK[mask]!(x, y) ? 1 : 0)
      }
  }
  const cw: number[] = []
  for (let i = 0; i + 8 <= bits.length; i += 8) cw.push(parseInt(bits.slice(i, i + 8).join(''), 2))
  // blokları ayır
  const nb = BLK[ver]!
  const ecc = ECC[ver]!
  const short = nb - (cw.length % nb)
  const shortLen = Math.floor(cw.length / nb)
  const blocks: number[][] = Array.from({ length: nb }, () => [])
  let k = 0
  for (let i = 0; i < shortLen + 1; i++)
    for (let j = 0; j < nb; j++) {
      if (i === shortLen - ecc && j < short) continue // kısa blokta veri bitti
      blocks[j]!.push(cw[k++]!)
    }
  // sendrom: her bloğun polinomu α^0..α^(ecc-1)'de sıfır
  for (const b of blocks)
    for (let r = 0; r < ecc; r++) {
      let acc = 0
      for (const c of b) acc = mul(acc, EXP[r]!) ^ c
      expect(acc, `blok sendromu (kök ${r})`).toBe(0)
    }
  const data = blocks.flatMap((b) => b.slice(0, b.length - ecc))
  const bitstr = data.map((c) => c.toString(2).padStart(8, '0')).join('')
  expect(bitstr.slice(0, 4)).toBe('0100') // bayt kipi
  const lenBits = ver >= 10 ? 16 : 8
  const len = parseInt(bitstr.slice(4, 4 + lenBits), 2)
  const bytes = new Uint8Array(len)
  for (let i = 0; i < len; i++) bytes[i] = parseInt(bitstr.slice(4 + lenBits + i * 8, 12 + lenBits + i * 8), 2)
  return { text: new TextDecoder().decode(bytes), mask }
}

describe('QR üretici (bağımsız çözücü ile)', () => {
  for (const t of [
    'https://tabtab.home.arpa:8443/tabtab-ca.crt',
    'http://localhost:5173/tabtab-ca.crt',
    'https://192.168.1.20:8443/tabtab-ca.crt',
    'abc',
    `${'A'.repeat(100)}-https://x.y/z?q=1`,
    `https://tabtab.home.arpa/${'k'.repeat(160)}`,
    'çğıöşü İ ✓',
  ])
    it(`geri okunur: ${t.slice(0, 30)}…`, () => {
      const m = encodeQr(t)!
      expect(m).not.toBeNull()
      expect(decode(m).text).toBe(t)
    })
})

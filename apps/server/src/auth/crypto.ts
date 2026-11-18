import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

// Küçük kriptografi yardımcıları: rastgele belirteç, sha256, sabit zamanlı karşılaştırma.

export const b64url = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64url')

/** `n` bayt rastgele, base64url. */
export const randomB64 = (n: number): string => b64url(randomBytes(n))

export const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex')

/** Sabit zamanlı eşitlik (uzunluk farkı erken döner; karşılaştırılan değerler hex özetidir). */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

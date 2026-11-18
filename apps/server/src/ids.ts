import { randomFillSync } from 'node:crypto'
import type { IdGen } from '@tabtab/domain'

// ULID (Crockford base32), monoton: aynı milisaniyede ikinci çağrı öncekinin +1'idir (KC-7, dahili fabrika).
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

function encodeTime(ms: number): string {
  let out = ''
  let t = ms
  for (let i = 0; i < 10; i++) {
    out = ALPHABET[t % 32]! + out
    t = Math.floor(t / 32)
  }
  return out
}

function randomDigits(): number[] {
  const bytes = new Uint8Array(16)
  randomFillSync(bytes)
  return Array.from(bytes, (b) => b % 32)
}

/** `now`: ULID zaman bileşeni için epoch ms (Clock'tan gelir). */
export function createUlid(now: () => number): () => string {
  let lastMs = -1
  let lastRand: number[] = []
  return () => {
    let ms = now()
    if (ms <= lastMs) {
      ms = lastMs
      // +1 (taşmalı)
      const r = lastRand.slice()
      let i = r.length - 1
      while (i >= 0) {
        if (r[i]! < 31) {
          r[i] = r[i]! + 1
          break
        }
        r[i] = 0
        i--
      }
      if (i < 0) {
        // 80 bit taştı: pratikte olmaz; zamanı ileri al.
        ms = lastMs + 1
        lastRand = randomDigits()
      } else lastRand = r
    } else lastRand = randomDigits()
    lastMs = ms
    return encodeTime(ms) + lastRand.map((d) => ALPHABET[d]).join('')
  }
}

/** Domain `IdGen` portu: önek yok sayılır (sunucuda ULID). */
export function ulidIdGen(now: () => number): IdGen {
  const next = createUlid(now)
  return { next: () => next() }
}

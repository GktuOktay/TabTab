import { randomInt } from 'node:crypto'
import { sha256Hex } from './crypto.js'

// Kayıt/kurtarma kodu: 8 kelime x 16 bit = 128 bit (§11.3, B-13). Kelime listesi 65 536 girişlidir ve
// 16 başlangıç x 16 uç = 256 hece, iki heceden bir kelime olarak üretilir; ezberlenebilir, okunması kolay.
// Listede çakışma yoktur (test/auth/words.test.ts doğrular).

const ONSETS = ['b', 'd', 'f', 'g', 'k', 'l', 'm', 'n', 'p', 'r', 's', 't', 'v', 'z', 'h', 'j']
const RIMES = ['a', 'e', 'i', 'o', 'u', 'al', 'en', 'il', 'on', 'ur', 'as', 'er', 'is', 'or', 'um', 'ak']
const SYLLABLES = ONSETS.flatMap((o) => RIMES.map((r) => o + r))

export const CODE_WORDS = 8
const wordAt = (n: number): string => SYLLABLES[n >> 8]! + SYLLABLES[n & 0xff]!

let reverse: Map<string, number> | undefined
function wordIndex(): Map<string, number> {
  if (!reverse) {
    reverse = new Map()
    for (let i = 0; i < 65536; i++) reverse.set(wordAt(i), i)
  }
  return reverse
}

export const WORD_COUNT = 65536
export const wordList = (): string[] => Array.from({ length: WORD_COUNT }, (_, i) => wordAt(i))

/** CSPRNG ile 8 kelimelik kod, `-` ile birleşik (örn. `balden-kimor-…`). */
export function generateCode(): string {
  return Array.from({ length: CODE_WORDS }, () => wordAt(randomInt(0, WORD_COUNT))).join('-')
}

/** Kullanıcı girdisini kanonik biçime getirir; 8 geçerli kelime değilse null. Boşluk, `-`, büyük/küçük harf serbest. */
export function normalizeCode(input: string): string | null {
  // `İ`.toLowerCase() `i` + birleşen nokta verir; Türkçe klavyede büyük harfle yazılan kod reddedilmesin.
  const words = input.trim().replaceAll('İ', 'i').toLowerCase().split(/[\s-]+/).filter(Boolean)
  if (words.length !== CODE_WORDS) return null
  const idx = wordIndex()
  return words.every((w) => idx.has(w)) ? words.join('-') : null
}

/** DB'de yalnız bu özet saklanır. */
export const codeHash = (canonical: string): string => sha256Hex(`tabtab-code-v1:${canonical}`)

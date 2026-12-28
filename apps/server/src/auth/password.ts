import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto'
import { assertOutsideTx } from '../db/async.js'

// Parola özeti (ADR-0008): Node yerleşik `crypto.scrypt`, N=2^15, r=8, p=1, kullanıcıya özgü 16 bayt tuz, 64 bayt çıktı.
// Biçim: `scrypt$N$r$p$tuz(b64url)$özet(b64url)`. Karşılaştırma sabit zamanlı (timingSafeEqual). Yeni bağımlılık yok.

export const SCRYPT = { N: 2 ** 15, r: 8, p: 1, keyLen: 64, saltLen: 16 } as const
/** scrypt bellek tavanı: 128 * N * r = 32 MiB; Node varsayılanı sınırda olduğundan açıkça verilir. */
const MAXMEM = 128 * SCRYPT.N * SCRYPT.r * 2

const derive = (password: string, salt: Buffer, o: { N: number; r: number; p: number; keyLen: number }): Promise<Buffer> =>
  new Promise((ok, fail) => {
    assertOutsideTx('scrypt')
    const opts: ScryptOptions = { N: o.N, r: o.r, p: o.p, maxmem: Math.max(MAXMEM, 128 * o.N * o.r * 2) }
    scrypt(password.normalize('NFKC'), salt, o.keyLen, opts, (err, key) => (err ? fail(err) : ok(key)))
  })

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SCRYPT.saltLen)
  const key = await derive(password, salt, SCRYPT)
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64url'), key.toString('base64url')].join('$')
}

/** Kapalı parola (spec 0024 REQ-13): hiçbir parola doğrulanmaz, yönetici yine vardır. */
export const DISABLED_HASH = 'scrypt$disabled'

/** Biçim bozuksa ya da parola yanlışsa false. Parametreler özetin içinden okunur (ileride artırılabilir). */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, salt, hash] = stored.split('$')
  if (alg !== 'scrypt' || !n || !r || !p || !salt || !hash) return false
  const N = Number(n)
  const R = Number(r)
  const P = Number(p)
  if (![N, R, P].every(Number.isInteger) || N < 2 ** 14 || N > 2 ** 20 || R < 1 || R > 32 || P < 1 || P > 16) return false
  const want = Buffer.from(hash, 'base64url')
  if (want.length < 16) return false
  const got = await derive(password, Buffer.from(salt, 'base64url'), { N, r: R, p: P, keyLen: want.length })
  return got.length === want.length && timingSafeEqual(got, want)
}

/** Var olmayan kullanıcıda da aynı işi yapmak için (zamanlama oracle'ı yok). */
let dummy: Promise<string> | undefined
export async function dummyVerify(password: string): Promise<void> {
  await verifyPassword(password, await (dummy ??= hashPassword('tabtab-dummy-password-0000')))
}

const COMMON = new Set([
  'password1234', 'password12345', 'passw0rd1234', '123456789012', '1234567890123', 'qwertyuiop12', 'qwertyuiopas', 'admin1234567', 'administrator', 'letmein12345',
  'welcome12345', 'changeme1234', 'iloveyou1234', 'abcdefghijkl', 'aaaaaaaaaaaa', '111111111111', '000000000000', 'tabtab123456', 'parola123456', 'sifre1234567',
])

/** Basit parola politikası (zxcvbn yok): en az 12 karakter, en çok 256, kullanıcı adını içermez, yaygın/tek tip değil. Hata kodu ya da null. */
export function passwordIssue(password: string, username?: string): 'too_short' | 'too_long' | 'contains_username' | 'too_common' | 'too_simple' | null {
  if (password.length < 12) return 'too_short'
  if (password.length > 256) return 'too_long'
  const lower = password.toLowerCase()
  if (username && username.length >= 3 && lower.includes(username.toLowerCase())) return 'contains_username'
  if (COMMON.has(lower)) return 'too_common'
  if (new Set(lower).size < 5) return 'too_simple'
  if (/^\d+$/.test(password) && sequential(password)) return 'too_simple'
  if (sequential(lower)) return 'too_simple'
  return null
}

/** Tamamı artan/azalan ardışık karakterlerden oluşuyor mu (abcdefghijkl, 123456789012...). */
function sequential(s: string): boolean {
  let up = true
  let down = true
  for (let i = 1; i < s.length; i++) {
    const d = s.charCodeAt(i) - s.charCodeAt(i - 1)
    if (d !== 1) up = false
    if (d !== -1) down = false
  }
  return up || down
}

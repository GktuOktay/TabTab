const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** İstemci tarafı ULID (Idempotency-Key için; kayıt kimliği değildir). */
export function ulid(now: number = Date.now()): string {
  let t = now
  let time = ''
  for (let i = 0; i < 10; i++) {
    time = ALPHABET[t % 32]! + time
    t = Math.floor(t / 32)
  }
  const rnd = new Uint8Array(16)
  crypto.getRandomValues(rnd)
  let tail = ''
  for (let i = 0; i < 16; i++) tail += ALPHABET[rnd[i]! % 32]
  return time + tail
}

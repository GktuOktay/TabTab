/**
 * Dış dünya portları (spec-0001 §5): domain saf kalır; zaman ve kimlik üretimi dışarıdan verilir.
 * Sunucuda gerçek saat ve ULID (`ulidx`), web mock'ta ve testlerde belirlenimli üreticiler.
 */
export interface Clock {
  /** ISO 8601 UTC dizgesi. */
  nowIso(): string
}

export interface IdGen {
  /** Yeni benzersiz kimlik. `prefix` yalnız okunabilirlik içindir (sunucuda yok sayılır). */
  next(prefix?: string): string
}

/** Sabit ya da elle ilerletilen saat (test ve mock için). */
export function fixedClock(iso: string): Clock & { set(iso: string): void } {
  let cur = iso
  return { nowIso: () => cur, set: (v) => (cur = v) }
}

/** Sıralı kimlik üretici: `<prefix>-<n>` (test ve mock için). */
export function sequentialIds(start = 1): IdGen {
  let n = start
  return { next: (prefix = 'id') => `${prefix}-${n++}` }
}

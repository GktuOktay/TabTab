import type { Clock as DomainClock } from '@tabtab/domain'

// Saat portu (spec-0001 §13, C-36). Sunucu kodu `Date.now()` çağırmaz; Clock enjekte edilir.
export interface Clock {
  now(): Date
}

export const systemClock: Clock = { now: () => new Date() }

/** Sunucu saatini domain'in `nowIso()` portuna çevirir. */
export function domainClock(clock: Clock): DomainClock {
  return { nowIso: () => clock.now().toISOString() }
}

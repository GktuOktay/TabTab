// Saat portu (spec-0001 §13, C-36). Sunucu kodu `Date.now()` çağırmaz; Clock enjekte edilir.
export interface Clock {
  now(): Date
}

export const systemClock: Clock = { now: () => new Date() }

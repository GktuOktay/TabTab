/**
 * Cron benzeri program (spec-0002 K-47). 5 alan: dakika saat gün-ay ay haftanın-günü; UTC.
 * Alan söz dizimi: `*`, `a`, `a-b`, `a,b,c`, `* /n` (adım), `a-b/n`. Haftanın günü 0-6 (0 = Pazar; 7 de Pazar sayılır).
 * Gün ve haftanın günü ikisi de kısıtlıysa klasik cron gibi VEYA ile birleşir. Saf: I/O yok.
 */
export interface CronSpec {
  minute: ReadonlySet<number>
  hour: ReadonlySet<number>
  dom: ReadonlySet<number>
  month: ReadonlySet<number>
  dow: ReadonlySet<number>
  domStar: boolean
  dowStar: boolean
}

const RANGES: ReadonlyArray<readonly [number, number]> = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
]

function parseField(src: string, lo: number, hi: number): Set<number> | null {
  const out = new Set<number>()
  for (const part of src.split(',')) {
    const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part)
    if (!m) return null
    const step = m[2] === undefined ? 1 : Number(m[2])
    if (step < 1) return null
    let a: number
    let b: number
    if (m[1] === '*') {
      a = lo
      b = hi
    } else if (m[1]!.includes('-')) {
      const [x, y] = m[1]!.split('-').map(Number) as [number, number]
      a = x
      b = y
    } else {
      a = Number(m[1])
      b = m[2] === undefined ? a : hi
    }
    if (a < lo || b > hi || a > b) return null
    for (let v = a; v <= b; v += step) out.add(v)
  }
  return out.size ? out : null
}

/** Geçersizse `null`. */
export function parseCron(expr: string): CronSpec | null {
  const f = expr.trim().split(/\s+/)
  if (f.length !== 5) return null
  const sets: Array<Set<number>> = []
  for (let i = 0; i < 5; i++) {
    const [lo, hi] = RANGES[i]!
    const s = parseField(f[i]!, lo, hi)
    if (!s) return null
    sets.push(s)
  }
  const dow = new Set([...sets[4]!].map((d) => (d === 7 ? 0 : d)))
  return { minute: sets[0]!, hour: sets[1]!, dom: sets[2]!, month: sets[3]!, dow, domStar: f[2] === '*', dowStar: f[4] === '*' }
}

export const isValidCron = (expr: string): boolean => parseCron(expr) !== null

function dayMatches(c: CronSpec, d: Date): boolean {
  const dom = c.dom.has(d.getUTCDate())
  const dow = c.dow.has(d.getUTCDay())
  if (c.domStar && c.dowStar) return true
  if (c.domStar) return dow
  if (c.dowStar) return dom
  return dom || dow
}

/** `after`'dan KESİN sonraki ilk eşleşen dakika (UTC); 5 yıl içinde yoksa `null` (ör. 31 Şubat). */
export function nextRun(expr: string, after: Date): Date | null {
  const c = parseCron(expr)
  if (!c) return null
  const d = new Date(Date.UTC(after.getUTCFullYear(), after.getUTCMonth(), after.getUTCDate(), after.getUTCHours(), after.getUTCMinutes() + 1))
  const limit = d.getTime() + 5 * 366 * 24 * 3600_000
  while (d.getTime() <= limit) {
    if (!c.month.has(d.getUTCMonth() + 1)) {
      d.setUTCMonth(d.getUTCMonth() + 1, 1)
      d.setUTCHours(0, 0, 0, 0)
      continue
    }
    if (!dayMatches(c, d)) {
      d.setUTCDate(d.getUTCDate() + 1)
      d.setUTCHours(0, 0, 0, 0)
      continue
    }
    if (!c.hour.has(d.getUTCHours())) {
      d.setUTCHours(d.getUTCHours() + 1, 0, 0, 0)
      continue
    }
    if (!c.minute.has(d.getUTCMinutes())) {
      d.setUTCMinutes(d.getUTCMinutes() + 1, 0, 0)
      continue
    }
    return d
  }
  return null
}

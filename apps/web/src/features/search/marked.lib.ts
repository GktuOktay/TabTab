export function parseMarked(s: string): Array<{ text: string; hit: boolean }> {
  const out: Array<{ text: string; hit: boolean }> = []
  let rest = s
  for (;;) {
    const a = rest.indexOf('[[')
    const b = a < 0 ? -1 : rest.indexOf(']]', a + 2)
    if (a < 0 || b < 0) break
    if (a > 0) out.push({ text: rest.slice(0, a), hit: false })
    out.push({ text: rest.slice(a + 2, b), hit: true })
    rest = rest.slice(b + 2)
  }
  if (rest) out.push({ text: rest, hit: false })
  return out
}

/** `[[`/`]]` işaretlerini atar (erişilebilir ad, düz metin). */
export const stripMarks = (s: string): string => s.replace(/\[\[|\]\]/g, '')

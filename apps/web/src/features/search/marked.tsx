import { Fragment, type ReactNode } from 'react'

// Sunucu vurgusu düz metindir: eşleşen sözcükler `[[` `]]` arasındadır (HTML değil). Burada React öğelerine çevrilir;
// ham HTML hiç yorumlanmaz, metin düğümü olarak kalır.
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

export function Marked({ text }: { text: string }): ReactNode {
  return (
    <>
      {parseMarked(text).map((p, i) => (
        <Fragment key={i}>{p.hit ? <mark className="sr-mark">{p.text}</mark> : p.text}</Fragment>
      ))}
    </>
  )
}

/** `[[`/`]]` işaretlerini atar (erişilebilir ad, düz metin). */
export const stripMarks = (s: string): string => s.replace(/\[\[|\]\]/g, '')

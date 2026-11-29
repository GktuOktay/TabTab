import { Fragment, type ReactNode } from 'react'
import { parseMarked } from './marked.lib'

// Sunucu vurgusu düz metindir: eşleşen sözcükler `[[` `]]` arasındadır (HTML değil). Burada React öğelerine çevrilir;
// ham HTML hiç yorumlanmaz, metin düğümü olarak kalır.
export function Marked({ text }: { text: string }): ReactNode {
  return (
    <>
      {parseMarked(text).map((p, i) => (
        <Fragment key={i}>{p.hit ? <mark className="sr-mark">{p.text}</mark> : p.text}</Fragment>
      ))}
    </>
  )
}

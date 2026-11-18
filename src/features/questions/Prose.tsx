import { Fragment, type ReactNode } from 'react'

function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return <strong key={i}>{part.slice(2, -2)}</strong>
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) return <code key={i}>{part.slice(1, -1)}</code>
    return <Fragment key={i}>{part}</Fragment>
  })
}

/** Küçük markdown alt kümesi: ##/### başlık, madde imi, ``` kod bloğu, **kalın**, `kod`. Müşteri görünümünde kod blokları gizlenir. */
export function Prose({ text, hideCode = false }: { text: string; hideCode?: boolean }) {
  const lines = text.split('\n')
  const out: ReactNode[] = []
  let i = 0
  let k = 0
  while (i < lines.length) {
    const line = lines[i]
    if (line.startsWith('```')) {
      const buf: string[] = []
      i++
      while (i < lines.length && !lines[i].startsWith('```')) buf.push(lines[i++])
      i++
      if (!hideCode)
        out.push(
          <pre key={k++} className="qa-code">
            <code>{buf.join('\n')}</code>
          </pre>,
        )
    } else if (/^#{2,3}\s/.test(line)) {
      const level = line.startsWith('###') ? 4 : 3
      const Tag = level === 3 ? 'h3' : 'h4'
      out.push(
        <Tag key={k++} className="qa-h">
          {inline(line.replace(/^#{2,3}\s/, ''))}
        </Tag>,
      )
      i++
    } else if (/^[-*]\s/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^[-*]\s/.test(lines[i])) items.push(lines[i++].replace(/^[-*]\s/, ''))
      out.push(
        <ul key={k++}>
          {items.map((t, j) => (
            <li key={j}>{inline(t)}</li>
          ))}
        </ul>,
      )
    } else if (!line.trim()) {
      i++
    } else {
      const buf: string[] = []
      while (i < lines.length && lines[i].trim() && !/^(```|#{2,3}\s|[-*]\s)/.test(lines[i])) buf.push(lines[i++])
      out.push(<p key={k++}>{inline(buf.join(' '))}</p>)
    }
  }
  return <div className="qa-prose">{out}</div>
}

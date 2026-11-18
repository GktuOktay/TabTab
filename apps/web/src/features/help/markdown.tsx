import { Fragment, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { classifyHref, type Block } from './parse'

/** Ağacı React öğelerine çevirir; HTML dizesi üretmez (React metni kaçırır), `dangerouslySetInnerHTML` yok. */

const INLINE = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\[[^\]]+\]\([^)\s]+\))|((?:^|(?<=[\s(]))\*[^*\s][^*]*\*)/g

function renderInline(text: string): ReactNode {
  const nodes: ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(INLINE)) {
    const idx = m.index ?? 0
    if (idx > last) nodes.push(text.slice(last, idx))
    const tok = m[0]
    if (m[1]) nodes.push(<code key={nodes.length}>{tok.slice(1, -1)}</code>)
    else if (m[2]) nodes.push(<strong key={nodes.length}>{renderInline(tok.slice(2, -2))}</strong>)
    else if (m[3]) {
      const lm = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(tok)
      const label = lm?.[1] ?? tok
      const href = lm?.[2] ?? ''
      const c = classifyHref(href)
      if (c.kind === 'internal') nodes.push(<Link key={nodes.length} to={c.to}>{renderInline(label)}</Link>)
      else if (c.kind === 'anchor') nodes.push(<a key={nodes.length} href={`#${c.hash}`} data-help-anchor={c.hash}>{renderInline(label)}</a>)
      else if (c.kind === 'external') nodes.push(<a key={nodes.length} href={c.href} target="_blank" rel="noreferrer noopener">{renderInline(label)}</a>)
      else nodes.push(<span key={nodes.length} className="help-repo" title={`Depo dosyası: ${href}`}>{renderInline(label)}</span>)
    } else nodes.push(<em key={nodes.length}>{tok.replace(/^\*|\*$/g, '')}</em>)
    last = idx + tok.length
  }
  if (last < text.length) nodes.push(text.slice(last))
  return nodes.length === 1 && typeof nodes[0] === 'string' ? nodes[0] : <Fragment>{nodes}</Fragment>
}

/** Ağacı React öğelerine çevirir. */
export function Markdown({ blocks }: { blocks: Block[] }) {
  return (
    <div className="help-md">
      {blocks.map((b, i) => {
        switch (b.kind) {
          case 'heading': {
            // Sayfanın h1'i "Yardım" başlığıdır; kılavuz başlıkları bir kademe aşağı çizilir (h1 -> h2).
            const H = `h${b.level + 1}` as 'h2' | 'h3' | 'h4' | 'h5'
            return <H key={i} id={b.id} tabIndex={-1} className={`lv${b.level}`}>{renderInline(b.text)}</H>
          }
          case 'paragraph':
            return <p key={i}>{renderInline(b.text)}</p>
          case 'code':
            return <pre key={i} tabIndex={0} aria-label="Kod örneği"><code>{b.text}</code></pre>
          case 'list': {
            const L = b.ordered ? 'ol' : 'ul'
            return <L key={i}>{b.items.map((it, n) => <li key={n}>{renderInline(it)}</li>)}</L>
          }
          case 'table':
            return (
              <div key={i} className="help-table" role="region" aria-label="Tablo" tabIndex={0}>
                <table>
                  <thead><tr>{b.head.map((c, n) => <th key={n} scope="col">{renderInline(c)}</th>)}</tr></thead>
                  <tbody>{b.rows.map((r, n) => <tr key={n}>{r.map((c, k) => <td key={k}>{renderInline(c)}</td>)}</tr>)}</tbody>
                </table>
              </div>
            )
          case 'quote':
            return <blockquote key={i}>{renderInline(b.text)}</blockquote>
          case 'rule':
            return <hr key={i} />
        }
      })}
    </div>
  )
}

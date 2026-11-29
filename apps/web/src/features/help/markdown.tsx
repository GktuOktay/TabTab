import { createElement, Fragment, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Info, Lightbulb, TriangleAlert, Wrench } from 'lucide-react'
import { classifyHref, type Block, type Tone } from './parse'
import { iconOf } from './icons'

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
const CALLOUT_ICON = { tip: Lightbulb, warn: TriangleAlert, info: Info } as const
const CALLOUT_LABEL: Record<Tone, string> = { tip: 'İpucu', warn: 'Dikkat', info: 'Bilgi' }

function Icon({ name, size = 18 }: { name?: string; size?: number }) {
  return createElement(iconOf(name), { size, strokeWidth: 1.75, 'aria-hidden': 'true' })
}

/** Ağacı React öğelerine çevirir. */
export function Markdown({ blocks }: { blocks: Block[] }) {
  return (
    <div className="help-md">
      <Blocks blocks={blocks} />
    </div>
  )
}

/** Blok listesini çizer (kapalı "Teknik ayrıntı" bölümünün içi de aynı yoldan geçer). */
function Blocks({ blocks }: { blocks: Block[] }) {
  return (
    <>
      {blocks.map((b, i) => {
        switch (b.kind) {
          case 'heading': {
            // Sayfanın h1'i "Yardım" başlığıdır; kılavuz başlıkları bir kademe aşağı çizilir (h1 -> h2).
            const H = `h${b.level + 1}` as 'h2' | 'h3' | 'h4' | 'h5'
            return (
              <H key={i} id={b.id} tabIndex={-1} className={`lv${b.level}`}>
                {b.icon && <span className="help-hi"><Icon name={b.icon} size={b.level <= 2 ? 20 : 16} /></span>}
                {renderInline(b.text)}
              </H>
            )
          }
          case 'paragraph':
            return <p key={i}>{renderInline(b.text)}</p>
          case 'code':
            return <pre key={i} tabIndex={0} aria-label="Kod örneği"><code>{b.text}</code></pre>
          case 'list': {
            if (b.ordered)
              return (
                <ol key={i} className="help-steps">
                  {b.items.map((it, n) => (
                    <li key={n}>
                      <span className="help-step-n" aria-hidden="true">{n + 1}</span>
                      <span className="help-step-t">{renderInline(it)}</span>
                      {b.icons[n] && <span className="help-step-i"><Icon name={b.icons[n]} /></span>}
                    </li>
                  ))}
                </ol>
              )
            const iconic = b.icons.some(Boolean)
            return (
              <ul key={i} className={iconic ? 'help-iconlist' : undefined}>
                {b.items.map((it, n) => (
                  <li key={n}>
                    {iconic && <span className="help-li-i"><Icon name={b.icons[n] ?? 'check'} size={16} /></span>}
                    <span>{renderInline(it)}</span>
                  </li>
                ))}
              </ul>
            )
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
          case 'callout': {
            const I = CALLOUT_ICON[b.tone]
            return (
              <aside key={i} className={`help-callout ${b.tone}`} role="note" aria-label={CALLOUT_LABEL[b.tone]}>
                <I size={20} strokeWidth={1.75} aria-hidden="true" />
                <p>{renderInline(b.text)}</p>
              </aside>
            )
          }
          case 'flow':
            return (
              <ol key={i} className="help-flow" aria-label="Akış">
                {b.steps.map((st, n) => (
                  <li key={n}>
                    {n > 0 && <ArrowRight className="help-flow-arrow" size={18} strokeWidth={1.75} aria-hidden="true" />}
                    <span className="help-flow-card">
                      <span className="help-flow-ic"><Icon name={st.icon} size={22} /></span>
                      <span>{renderInline(st.text)}</span>
                    </span>
                  </li>
                ))}
              </ol>
            )
          case 'details':
            return (
              <details key={i} className="help-details">
                <summary><Wrench size={16} strokeWidth={1.75} aria-hidden="true" /> {b.summary}</summary>
                <div className="help-details-body"><Blocks blocks={b.blocks} /></div>
              </details>
            )
          case 'rule':
            return <hr key={i} />
        }
      })}
    </>
  )
}

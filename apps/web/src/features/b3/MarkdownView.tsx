import { Children, isValidElement, useEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import ReactMarkdown, { type Components } from 'react-markdown'
import rehypeSanitize from 'rehype-sanitize'
import remarkGfm from 'remark-gfm'
import { DiagramViewer } from '../../ui'
import { renderDiagram, type DiagramKind } from './diagramRender'
import { buildResolver, wikiToMarkdown, type WikiTarget } from './wiki'
import type { GlossaryTermT } from '../glossary/glossaryApi'
import { buildMatcher, highlightChildren } from '../glossary/glossaryMatch'

// WP-5: süzülmüş markdown görünümü. Ham HTML yorumlanmaz (rehype-raw yok), çıktı ayrıca rehype-sanitize'dan geçer; `[[bağ]]` uygulama bağına,
// ```mermaid / ```dot blokları süzülmüş SVG görüntüsüne dönüşür.

const LANG = /language-([\w-]+)/

export function DiagramView({ kind, source }: { kind: DiagramKind; source: string }) {
  const id = `${kind}\0${source}`
  const [state, setState] = useState<{ id: string; url?: string; error?: string } | null>(null)
  useEffect(() => {
    let live = true
    renderDiagram(kind, source.trim()).then(
      (url) => live && setState({ id, url }),
      (e: unknown) => live && setState({ id, error: e instanceof Error ? e.message : 'Diyagram çizilemedi.' }),
    )
    return () => {
      live = false
    }
  }, [kind, source, id])
  const cur = state?.id === id ? state : null
  const name = kind === 'mermaid' ? 'Mermaid diyagramı' : 'Graphviz diyagramı'
  return (
    <figure className="b3-diagram" data-diagram={kind}>
      {cur?.url ? (
        <DiagramViewer src={cur.url} alt={name} filename={kind === 'mermaid' ? 'mermaid' : 'graphviz'} />
      ) : cur?.error ? (
        <>
          <p role="alert" className="small">{cur.error}</p>
          <pre className="b3-body">{source}</pre>
        </>
      ) : (
        <p className="small" role="status">Diyagram çiziliyor…</p>
      )}
    </figure>
  )
}

function blockOf(children: ReactNode): { lang: string; text: string } | null {
  const only = Children.toArray(children)[0]
  if (!isValidElement(only)) return null
  const el = only as ReactElement<{ className?: string; children?: ReactNode }>
  const m = LANG.exec(el.props.className ?? '')
  const text = Children.toArray(el.props.children).filter((c): c is string => typeof c === 'string').join('')
  return m ? { lang: m[1]!, text: text.replace(/\n$/, '') } : null
}

const components: Components = {
  pre({ children }) {
    const b = blockOf(children)
    if (b?.lang === 'mermaid') return <DiagramView kind="mermaid" source={b.text} />
    if (b && (b.lang === 'dot' || b.lang === 'graphviz')) return <DiagramView kind="dot" source={b.text} />
    return <pre>{children}</pre>
  },
  a({ href, children }) {
    if (href && href.startsWith('/') && !href.startsWith('//')) return <Link to={href} className="b3-wiki">{children}</Link>
    if (href && /^(https?:|mailto:)/i.test(href)) return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
    return <span>{children}</span>
  },
  img({ alt }) {
    return <span className="small">[görsel: {alt ?? ''}]</span> // dış görsel yüklenmez (CSP ve gizlilik)
  },
}

const MARKED = ['p', 'li', 'td', 'th', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'em', 'blockquote'] as const

/** WP-19 (F-85): sözlük terimleri düz metin düğümlerinde vurgulanır (ipucu); kod ve bağlantılara dokunulmaz. */
function withGlossary(terms: readonly GlossaryTermT[]): Components {
  const matcher = buildMatcher(terms)
  if (!matcher) return components
  const extra: Record<string, (p: { children?: ReactNode }) => ReactElement> = {}
  for (const tag of MARKED) {
    const Tag = tag
    extra[tag] = ({ children }) => <Tag>{highlightChildren(children, matcher)}</Tag>
  }
  return { ...components, ...extra } as Components
}

export function MarkdownView({ md, targets = [], testId, glossary = [] }: { md: string; targets?: readonly WikiTarget[]; testId?: string; glossary?: readonly GlossaryTermT[] }) {
  const resolve = useMemo(() => buildResolver(targets), [targets])
  const text = useMemo(() => wikiToMarkdown(md, resolve), [md, resolve])
  const comps = useMemo(() => withGlossary(glossary), [glossary])
  return (
    <div className="b3-md" data-testid={testId}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]} components={comps}>
        {text}
      </ReactMarkdown>
    </div>
  )
}

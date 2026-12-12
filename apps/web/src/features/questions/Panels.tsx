import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { Avatar, Button, EmptyState, Lozenge, ProjectBadge, RelativeTime, Textarea, buttonClass } from '../../ui'
import { useAgentList, useCustomerView } from '../../data'
import type { Comment } from '@tabtab/domain'
import type { Project } from '@tabtab/domain'
import { TEAM_LABEL } from './labels'
import { useResolvedLinks } from './hooks'
import { t } from '../dashboard/copy'

/** Neden zinciri: nereden geldi / neyi doğurdu. */
export function CauseChain({ from, to }: { from: string[]; to: string[] }) {
  const a = useResolvedLinks(from)
  const b = useResolvedLinks(to)
  if (!a.length && !b.length) return <p className="qa-muted">Bağlı kayıt yok.</p>
  const group = (title: string, list: typeof a) =>
    list.length > 0 && (
      <div className="qa-chain-col">
        <h4>{title}</h4>
        <ul className="qa-chain">
          {list.map((l) => (
            <li key={l.id}>
              <Lozenge>{l.kind}</Lozenge> {l.archived ? <><span>{l.key}</span> <Lozenge tone="def">{t('archive.link.label')}</Lozenge></> : <Link to={l.to}>{l.key}</Link>} <span>{l.title}</span>
            </li>
          ))}
        </ul>
      </div>
    )
  return (
    <div className="qa-chain-grid">
      {group('Nereden geldi', a)}
      {group('Neyi doğurdu', b)}
    </div>
  )
}

const COLORS = (id: string, agents: Array<{ id: string; color: string; short: string }>) => agents.find((a) => a.id === id)

export function CommentList({ comments, onAdd, readOnly }: { comments: Comment[]; onAdd?: (text: string) => boolean | Promise<boolean>; readOnly?: boolean }) {
  const agents = useAgentList()
  const customerView = useCustomerView()
  const [text, setText] = useState('')
  const shown = customerView ? comments.filter((c) => c.author === 'ceo' && c.visibility !== 'internal') : comments
  return (
    <div>
      {shown.length === 0 && <p className="qa-muted">Henüz yorum yok.</p>}
      <ul className="qa-comments" aria-label="Konuşma">
        {shown.map((c) => {
          const ag = COLORS(c.author, agents)
          return (
            <li key={c.id}>
              <Avatar label={ag?.short ?? 'CEO'} color={ag?.color} size="sm" title={c.author === 'ceo' ? 'CEO' : c.author} />
              <div>
                <div className="qa-comment-meta">
                  <strong>{c.author === 'ceo' ? 'CEO' : customerView ? TEAM_LABEL : c.author}</strong> · <RelativeTime value={c.at} />
                </div>
                <div>{c.text}</div>
              </div>
            </li>
          )
        })}
      </ul>
      {onAdd && !readOnly && (
        <form
          className="qa-comment-form"
          onSubmit={(e) => {
            e.preventDefault()
            void Promise.resolve(onAdd(text)).then((ok) => ok && setText(''))
          }}
        >
          <Textarea label="Yorum ekle" value={text} onChange={(e) => setText(e.target.value)} rows={2} />
          <Button type="submit" size="sm" disabled={!text.trim()}>
            Yorum gönder
          </Button>
        </form>
      )}
    </div>
  )
}

export function NotFound({ what, back }: { what: string; back: string }) {
  return <EmptyState title={`${what} bulunamadı`} description="Kayıt silinmiş ya da müşteri görünümünde gizli olabilir." action={<Link to={back}>Listeye dön</Link>} />
}

/** Başlığın üstünde proje rozeti. */
export function ProjectLine({ project }: { project: Project | undefined }) {
  if (!project) return null
  return (
    <div className="qa-projline">
      <ProjectBadge short={project.short} color={project.color} title={`Proje: ${project.title}`} />
    </div>
  )
}

/** Liste sırasına göre önceki/sonraki (kapsam, süzgeç ve sıralama korunur). */
export function RecordNavButtons({
  prev,
  next,
  index,
  total,
  to,
  noun,
}: {
  prev: { id: string } | null
  next: { id: string } | null
  index: number
  total: number
  to: (id: string) => string
  noun: string
}) {
  if (total < 2 || index < 0) return null
  return (
    <div className="qa-recnav">
      <span className="qa-muted" aria-live="polite">
        {index + 1} / {total}
      </span>
      {prev ? (
        <Link className={buttonClass({ variant: 'ghost', size: 'sm', icon: true })} to={to(prev.id)} aria-label={`Listede bir yukarıdaki ${noun}`} rel="prev">
          <ChevronUp size={16} strokeWidth={1.75} aria-hidden="true" />
        </Link>
      ) : (
        <Button size="sm" variant="subtle" icon disabled aria-label={`Listede bir yukarıdaki ${noun}`}>
          <ChevronUp size={16} strokeWidth={1.75} aria-hidden="true" />
        </Button>
      )}
      {next ? (
        <Link className={buttonClass({ variant: 'ghost', size: 'sm', icon: true })} to={to(next.id)} aria-label={`Listede bir aşağıdaki ${noun}`} rel="next">
          <ChevronDown size={16} strokeWidth={1.75} aria-hidden="true" />
        </Link>
      ) : (
        <Button size="sm" variant="subtle" icon disabled aria-label={`Listede bir aşağıdaki ${noun}`}>
          <ChevronDown size={16} strokeWidth={1.75} aria-hidden="true" />
        </Button>
      )}
    </div>
  )
}

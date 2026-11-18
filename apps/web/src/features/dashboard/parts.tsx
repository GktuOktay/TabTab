import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Button, Card, CountBadge, EmptyState, Modal, ProjectBadge, RelativeTime, Textarea, type CountTone } from '../../ui'
import { useStore } from '../../mocks/store'
import type { AppNotification, Expectation } from '@tabtab/domain'
import { dyn, pc } from '../../ui/dyn'

export function Bar({ value, label }: { value: number; label: string }) {
  return (
    <div className={`dash-bar${value >= 100 ? ' ok' : ''}`} role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
      <i className="dv-w" ref={dyn({ '--dv-w': pc(value) })} />
    </div>
  )
}

export function Section({ title, count, tone, actions, children, id }: { title: string; count?: number; tone?: CountTone; actions?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <Card aria-labelledby={id}>
      <div className="dash-card-h">
        <h2 id={id}>
          {title} {count !== undefined && <CountBadge value={count} tone={tone} hideZero={false} />}
        </h2>
        {actions}
      </div>
      {children}
    </Card>
  )
}

export function ProjectDot({ projectId, name }: { projectId: string; name?: boolean }) {
  const p = useStore((s) => s.projects.find((x) => x.id === projectId))
  return p ? <ProjectBadge short={p.short} color={p.color} size="sm" title={p.title} name={name ? p.title : undefined} /> : null
}

/** Ajan etkinliği akışı: bildirimlerden. */
export function ActivityFeed({ items, empty = 'Henüz etkinlik yok.', badges }: { items: AppNotification[]; empty?: string; badges?: boolean }) {
  const projects = useStore((s) => s.projects)
  if (!items.length) return <EmptyState title={empty} />
  return (
    <ul className="dash-list" aria-label="Etkinlik akışı">
      {items.map((n) => (
        <li key={n.id}>
          <div className="t">
            {badges && <ProjectDot projectId={n.projectId} />} <Link to={n.to}>{n.title}</Link>
            <div className="m">{n.meta || projects.find((p) => p.id === n.projectId)?.title}</div>
          </div>
          <span className="dash-time"><RelativeTime value={n.createdAt} /></span>
        </li>
      ))}
    </ul>
  )
}

/** "Yaptım + not": beklenen işi kapatmadan önce kısa not alır. */
export function DoneButton({ e }: { e: Expectation }) {
  const complete = useStore((s) => s.completeExpectation)
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const close = () => {
    setOpen(false)
    setNote('')
  }
  return (
    <>
      <Button size="sm" aria-label={`${e.key} yaptım`} onClick={() => setOpen(true)}>Yaptım</Button>
      <Modal
        open={open}
        onClose={close}
        title={`${e.key} yapıldı`}
        size="sm"
        footer={
          <>
            <Button variant="subtle" onClick={close}>Vazgeç</Button>
            <Button variant="primary" onClick={() => { complete(e.id, note); close() }}>Yaptım</Button>
          </>
        }
      >
        <p className="subtle">{e.title}</p>
        <Textarea label="Not (isteğe bağlı)" rows={3} value={note} onChange={(ev) => setNote(ev.target.value)} />
      </Modal>
    </>
  )
}

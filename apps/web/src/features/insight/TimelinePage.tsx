import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useAllProjects, useDecisions, useSpecs } from '../../data'
import { DATA_SOURCE } from '../../repo'
import { useScope } from '../../mocks/scope'
import { EmptyState, Lozenge, PageHeader, ProjectBadge, RelativeTime, Skeleton } from '../../ui'
import { insightApi, type InsightApi, type TimelineItemT } from './insightApi'
import { inRange, timelineFromDecisions } from './insightLib'
import './insight.css'

// Karar zaman çizelgesi (F-74): kabul edilen ve yerine yenisi konan kararlar, kabul anına göre yeniden eskiye; her kararda neden,
// hangi soruya cevaben alındığı ve doğan spec bağlantıları. Tarih süzgeci. Metinler (neden) düz metin olarak çizilir.

function HttpBody({ api, project, from, to }: { api?: InsightApi | undefined; project: string | undefined; from: string; to: string }) {
  const remote = useQuery({
    queryKey: ['insight', 'timeline', project ?? '*', from, to],
    queryFn: async () => {
      const r = await (api ?? insightApi()).timeline({ project, from, to })
      if (!r.ok) throw new Error(r.reason)
      return r.data.items
    },
  })
  const { ids, isAll } = useScope()
  if (remote.isError) return <div className="dash-warn" role="alert">{remote.error instanceof Error ? remote.error.message : 'Zaman çizelgesi yüklenemedi.'}</div>
  return <List items={remote.data?.filter((i) => isAll || ids.includes(i.projectId))} />
}

function MockBody({ from, to }: { from: string; to: string }) {
  const { ids } = useScope()
  const decisions = useDecisions().data
  const specs = useSpecs().data
  const items = useMemo(
    () =>
      timelineFromDecisions(decisions, specs)
        .filter((i) => ids.includes(i.projectId))
        .filter((i) => inRange(i.decidedAt, from, to)),
    [decisions, specs, ids, from, to],
  )
  return <List items={items} />
}

function List({ items }: { items: TimelineItemT[] | undefined }) {
  const { single } = useScope()
  const projects = useAllProjects().data
  const projectOf = (id: string) => projects.find((p) => p.id === id)
  if (items === undefined) return <Skeleton lines={4} />
  if (items.length === 0) return <EmptyState title="Bu aralıkta karar yok" description="Kabul edilen kararlar burada tarih sırasıyla görünür." />
  return (
    <ol className="ins-timeline" aria-label="Kararlar">
      {items.map((d) => {
        const p = projectOf(d.projectId)
        return (
          <li key={d.id} className={`ins-item ${d.status}`} aria-label={`${d.key}: ${d.title}`}>
            <div className="ins-when">
              <RelativeTime value={d.decidedAt} />
              <span className="small">{d.decidedAt.slice(0, 10)}</span>
            </div>
            <div className="ins-card">
              <div className="ins-head">
                <Link className="mono" to={`/kararlar/${d.id}`}>{d.key}</Link>
                {p && !single && <ProjectBadge short={p.short} color={p.color} title={p.title} />}
                <Lozenge tone={d.status === 'accepted' ? 'done' : 'def'}>{d.status === 'accepted' ? 'Kabul edildi' : 'Yerine yenisi kondu'}</Lozenge>
                <b>{d.title}</b>
              </div>
              {d.chosenLabel && <p className="ins-line">Seçilen: <b>{d.chosenLabel}</b></p>}
              {d.reason && <p className="ins-line"><span className="ins-k">Neden:</span> {d.reason}</p>}
              <p className="ins-links">
                {d.question && <span>Soru: <Link className="mono" to={`/sorular/${d.question.id}`}>{d.question.key}</Link></span>}
                {d.supersedes && <span>Yerini aldı: <Link className="mono" to={`/kararlar/${d.supersedes.id}`}>{d.supersedes.key}</Link></span>}
                {d.supersededBy && <span>Yerine geçen: <Link className="mono" to={`/kararlar/${d.supersededBy.id}`}>{d.supersededBy.key}</Link>{d.supersededAt ? ` (${d.supersededAt.slice(0, 10)})` : ''}</span>}
                {d.specs.map((s) => (
                  <span key={s.id}>Spec: <Link className="mono" to={`/specler/${s.id}`}>{s.key}</Link></span>
                ))}
              </p>
              {d.supersededReason && <p className="ins-line"><span className="ins-k">Değişim nedeni:</span> {d.supersededReason}</p>}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

export function DecisionTimelinePage({ api }: { api?: InsightApi }) {
  const http = api !== undefined || DATA_SOURCE === 'http'
  const { single } = useScope()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Bilgi' }, { label: 'Kararlar', to: '/kararlar' }, { label: 'Zaman çizelgesi' }]}
        title="Karar zaman çizelgesi"
        description="Hangi karar ne zaman alındı, neden, hangi soruya cevaben ve hangi spec'i doğurdu."
        actions={<Link className="btn" to="/kararlar">Karar listesi</Link>}
      />
      <div className="ins-bar" role="group" aria-label="Tarih süzgeci">
        <label>
          Başlangıç <input type="date" aria-label="Başlangıç tarihi" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          Bitiş <input type="date" aria-label="Bitiş tarihi" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
        </label>
        {(from || to) && (
          <button type="button" className="btn" onClick={() => { setFrom(''); setTo('') }}>
            Süzgeci temizle
          </button>
        )}
      </div>
      {http ? <HttpBody api={api} project={single ?? undefined} from={from} to={to} /> : <MockBody from={from} to={to} />}
    </>
  )
}

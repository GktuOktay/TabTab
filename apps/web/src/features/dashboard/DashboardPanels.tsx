import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Button, Lozenge, RelativeTime, Segmented } from '../../ui'
import { useActions, useIssueMeta } from '../../data'
import { useScope, useScopedTo } from '../../mocks/scope'
import type { Project } from '@tabtab/domain'
import { buildQueue, QUEUE_KIND_LABEL, type QueueItem, type QueueKind } from './queueLib'
import { useProjectStats, type DashData } from './mocks'
import { Bar, DoneButton, ProjectDot, Section } from './parts'

const PAGE = 8

export function DecisionQueue({ d, filter, onFilter, onReject }: { d: DashData; filter: QueueKind | 'all'; onFilter: (k: QueueKind | 'all') => void; onReject: (a: { id: string; title: string }) => void }) {
  const nav = useNavigate()
  const { multi } = useScope()
  const { answerQuestion, decideApproval } = useActions()
  const [shown, setShown] = useState(PAGE)
  const all = useMemo(() => buildQueue({ questions: d.openQuestions, approvals: d.pendingApprovals, expectations: d.waiting, notifications: d.notifications }), [d])
  const items = filter === 'all' ? all : all.filter((x) => x.kind === filter)
  const options: Array<{ value: QueueKind | 'all'; label: string }> = [{ value: 'all', label: `Hepsi ${all.length}` }, ...(['soru', 'onay', 'beklenen'] as QueueKind[]).map((k) => ({ value: k, label: `${QUEUE_KIND_LABEL[k]} ${all.filter((x) => x.kind === k).length}` }))]

  const actions = (x: QueueItem) => {
    if (x.question) {
      const q = x.question
      return (
        <>
          <Button size="sm" variant="primary" aria-label={`${x.key} cevapla`} onClick={() => nav(x.to)}>Cevapla</Button>
          {q.recommendedOptionId && <Button size="sm" aria-label={`${x.key} için öneriyi seç`} onClick={() => void answerQuestion(q.id, { optionId: q.recommendedOptionId })}>Öneriyi seç</Button>}
        </>
      )
    }
    if (x.approval) {
      const a = x.approval
      if (a.type === 'imza' && a.specId) return <Button size="sm" variant="warn" aria-label={`${x.key} imzala`} onClick={() => nav(x.to)}>İmzala</Button>
      return (
        <>
          <Button size="sm" variant="primary" aria-label={`${a.title} onayla`} onClick={() => void decideApproval(a.id, 'approved')}>Onayla</Button>
          <Button size="sm" aria-label={`${a.title} reddet`} onClick={() => onReject({ id: a.id, title: a.title })}>Reddet</Button>
        </>
      )
    }
    return x.expectation ? (
      <>
        <DoneButton e={x.expectation} />
        <Button size="sm" variant="subtle" onClick={() => nav(x.to)}>Aç</Button>
      </>
    ) : null
  }

  return (
    <Section id="q-list" title="Sıradaki kararların" count={all.length} tone="n">
      <div className="dash-q-h">
        <Segmented<QueueKind | 'all'> aria-label="Karar türü" value={filter} onChange={onFilter} options={options} />
      </div>
      {items.length === 0 ? <p className="subtle">Bekleyen karar yok.</p> : (
        <ul className="dash-list" aria-label="Sıradaki kararlar">
          {items.slice(0, shown).map((x) => (
            <li key={x.id}>
              <div className="t">
                {multi && <ProjectDot projectId={x.projectId} />} <Link to={x.to}>{x.key} · {x.title}</Link>
                <div className="m">
                  <Lozenge tone={x.kind === 'soru' ? 'q' : x.kind === 'onay' ? 'warn' : 'def'}>{QUEUE_KIND_LABEL[x.kind]}</Lozenge> {x.urgency === 2 && <Lozenge tone="err">Acil</Lozenge>} {x.meta} · <RelativeTime value={x.createdAt} />
                </div>
              </div>
              <div className="dash-acts">{actions(x)}</div>
            </li>
          ))}
        </ul>
      )}
      {items.length > shown && <div className="dash-more"><Button size="sm" variant="subtle" onClick={() => setShown(shown + PAGE)}>Daha fazla göster ({items.length - shown})</Button></div>}
    </Section>
  )
}

export function ProjectHealth({ d }: { d: DashData }) {
  const to = useScopedTo()
  const stats = useProjectStats(d.projects)
  const cycles = useIssueMeta().data.cycles
  const active = (p: Project) => cycles.find((c) => c.projectId === p.id && c.status === 'active')
  const cyclePct = (cid: string) => {
    const list = d.issues.filter((i) => i.cycleId === cid)
    return list.length ? Math.round((list.filter((i) => i.status === 'done').length / list.length) * 100) : 0
  }
  return (
    <Section id="h-list" title="Proje sağlığı" actions={<Link to={to('/projeler')}>Projeler</Link>}>
      {d.projects.length === 0 ? <p className="subtle">Kapsamda proje yok.</p> : (
        <ul className="dash-health" aria-label="Proje sağlığı">
          {d.projects.map((p) => {
            const s = stats[p.id]
            const c = active(p)
            if (!s) return null
            return (
              <li key={p.id}>
                <div className="dash-health-h">
                  <span className="u-display-inline-flex_gap-8_align-items-center"><ProjectDot projectId={p.id} /><Link to={`/projeler/${p.id}`}>{p.title}</Link></span>
                  <Lozenge tone={s.maxRisk >= 15 ? 'err' : s.maxRisk >= 8 ? 'warn' : 'def'}>Risk: {s.riskLabel}</Lozenge>
                </div>
                <div className="m subtle">{s.phase ? `${s.phase.title} · %${s.progress}` : 'Aktif faz yok'}</div>
                <Bar value={s.progress} label={`${p.title} faz ilerlemesi`} />
                {c && (
                  <>
                    <div className="m subtle">{c.name} · %{cyclePct(c.id)}</div>
                    <Bar value={cyclePct(c.id)} label={`${p.title} ${c.name} ilerlemesi`} />
                  </>
                )}
                <div className="dash-health-m"><span>{s.openIssues} açık iş</span><span>{s.questions} soru</span><span>{s.signatures + s.approvals} imza/onay</span></div>
              </li>
            )
          })}
        </ul>
      )}
    </Section>
  )
}

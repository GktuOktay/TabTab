import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Button, Lozenge, ProjectBadge, RelativeTime, Segmented } from '../../ui'
import { useActions, usePlanRecords, useIssueMeta } from '../../data'
import { useScope, useScopedTo } from '../../mocks/scope'
import { buildQueue, QUEUE_KIND_LABEL, type QueueItem, type QueueKind } from './queueLib'
import type { DashData } from './mocks'
import { buildProjectRows } from './projectRows'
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

export function ProjectList({ d }: { d: DashData }) {
  const to = useScopedTo()
  const cycles = useIssueMeta().data.cycles
  const phases = usePlanRecords('phases')
  const rows = useMemo(() => buildProjectRows(d, cycles, phases), [d, cycles, phases])
  return (
    <Section id="h-list" title="Projeler" actions={<Link to={to('/projeler')}>Tümü</Link>}>
      {rows.length === 0 ? <p className="subtle">Kapsamda proje yok.</p> : (
        <ul className="dash-prj" aria-label="Projeler">
          {rows.map((r) => (
            <li key={r.project.id}>
              <div className="dash-prj-h">
                <ProjectBadge short={r.project.short} color={r.project.color} logo={r.project.logo} size="sm" />
                <Link to={`/projeler/${r.project.id}`}>{r.project.title}</Link>
                <span className="dash-prj-ph subtle">{r.phase ?? 'Aktif faz yok'}</span>
              </div>
              {r.cycle && (
                <div className="dash-prj-c">
                  <Bar value={r.cycle.pct} label={`${r.project.title} ${r.cycle.name} ilerlemesi`} />
                  <span className="subtle">{r.cycle.name}: {r.cycle.done}/{r.cycle.total} iş · %{r.cycle.pct}</span>
                </div>
              )}
              <div className="dash-prj-b">
                {r.needs === 0 ? <span className="subtle">Sizden bekleyen yok</span> : (
                  <span className="dash-prj-need">
                    {[
                      r.questions > 0 && <Link key="q" to={`/sorular?p=${r.project.id}`}>{r.questions} soru</Link>,
                      r.signatures > 0 && <Link key="s" to={`/onaylar?p=${r.project.id}`}>{r.signatures} imza</Link>,
                      r.approvals > 0 && <Link key="a" to={`/onaylar?p=${r.project.id}`}>{r.approvals} onay</Link>,
                    ].filter(Boolean).flatMap((x, i) => (i ? [', ', x] : [x]))}{' bekliyor'}
                  </span>
                )}
                {r.overdue > 0 && <Link className="dash-prj-bad" to={`/isler?p=${r.project.id}&qk=overdue`}>{r.overdue} geciken</Link>}
                {r.blocked > 0 && <Link className="dash-prj-bad" to={`/isler?p=${r.project.id}&f.status=blocked`}>{r.blocked} engelli</Link>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

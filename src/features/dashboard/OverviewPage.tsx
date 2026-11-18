import { useMemo } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Card, EmptyState, Lozenge, PageHeader, RelativeTime } from '../../ui'
import { useProject, useProjectRecords, visibleRecords } from '../../mocks/selectors'
import { useStore } from '../../mocks/store'
import { useDashData, GROUP_LABEL, KIND_LABEL, issueStats, isOverdue } from './mocks'
import { ActivityFeed, Bar, Section } from './parts'
import './dashboard.css'

const PHASE_STATUS = { planned: 'Planlı', active: 'Sürüyor', done: 'Bitti' } as const
const PHASE_TONE = { planned: 'def', active: 'prog', done: 'done' } as const

export function OverviewPage() {
  const { projectId = '' } = useParams()
  const project = useProject(projectId)
  const d = useDashData()
  const cv = useStore((s) => s.customerView)
  const phases = useProjectRecords('phases', projectId)
  const wps = useProjectRecords('workPackages', projectId)
  const tasks = useProjectRecords('issues', projectId)
  const reqs = useProjectRecords('requirements', projectId)
  const decisions = useProjectRecords('decisions', projectId)
  const specs = useProjectRecords('specs', projectId)
  const deliveries = useProjectRecords('deliveries', projectId)
  const questions = useProjectRecords('questions', projectId)
  const issueStates = useStore((s) => s.issueStates)
  const cycles = useStore((s) => s.cycles)
  const allGoals = useStore((s) => s.goals)
  const goals = useMemo(() => visibleRecords(allGoals.filter((g) => g.projectId === projectId), cv), [allGoals, projectId, cv])
  const openQ = d.openQuestions.filter((q) => q.projectId === projectId)
  const pend = d.pendingApprovals.filter((a) => a.projectId === projectId)
  const wait = d.waiting.filter((w) => w.projectId === projectId)
  const activity = d.notifications.filter((n) => n.projectId === projectId).slice(0, 6)
  const stats = useMemo(() => {
    const g = new Map(issueStates.map((x) => [x.id, x.group]))
    return issueStats(tasks, (i) => g.get(i.stateId) ?? 'backlog')
  }, [tasks, issueStates])
  const cycle = cycles.find((c) => c.projectId === projectId && c.status === 'active')
  const cycleIssues = cycle ? tasks.filter((t) => t.cycleId === cycle.id) : []
  const cycleDone = cycleIssues.filter((t) => t.status === 'done').length
  const cyclePct = cycleIssues.length ? Math.round((cycleDone / cycleIssues.length) * 100) : 0
  if (!project) return null
  const q = `?p=${projectId}`

  const chain = [
    { label: 'Amaç', n: goals.length, to: `/projeler/${projectId}?t=amac` },
    { label: 'İsterler', n: reqs.length, to: `/isterler${q}` },
    { label: 'Sorular', n: questions.length, to: `/sorular${q}` },
    { label: 'Kararlar', n: decisions.length, to: `/kararlar${q}` },
    { label: "Spec'ler", n: specs.length, to: `/specler${q}` },
    { label: 'İşler', n: tasks.length, to: `/isler${q}` },
    { label: 'Teslimler', n: deliveries.length, to: `/teslimler${q}` },
  ]
  return (
    <>
      <PageHeader crumbs={[{ label: 'Projeler', to: '/projeler' }, { label: project.title }, { label: 'Özet' }]} title="Özet" meta={<Lozenge tone="prog">{project.title}</Lozenge>} description={project.description} />
      <div className="dash-grid dash-2">
        <Section id="o-c" title="Müşteri planı">
          {phases.length === 0 ? <EmptyState title="Plan yok" /> : (
            <ul className="dash-list">
              {phases.map((f) => (
                <li key={f.id}>
                  <div className="t"><b>{f.key} · {f.title}</b> <Lozenge tone={PHASE_TONE[f.status]}>{PHASE_STATUS[f.status]}</Lozenge><div className="m">{f.customerSummary}</div><Bar value={f.progress} label={`${f.title} ilerleme`} /></div>
                  <span className="dash-time">%{f.progress}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>
        {!cv && (
          <Section id="o-t" title="Teknik plan" actions={<Link to={`/plan${q}`}>Plana git</Link>}>
            {phases.length === 0 ? <EmptyState title="Plan yok" /> : (
              <ul className="dash-list">
                {phases.map((f) => {
                  const fw = wps.filter((w) => w.phaseId === f.id)
                  const ft = tasks.filter((t) => t.phaseId === f.id)
                  const done = ft.filter((t) => t.status === 'done').length
                  const late = ft.filter((t) => isOverdue(t)).length
                  return (
                    <li key={f.id}>
                      <div className="t"><b>{f.key} · {f.title}</b><div className="m">{fw.length} iş paketi · {done}/{ft.length} görev bitti</div></div>
                      {late > 0 ? <Lozenge tone="err">{late} gecikmiş</Lozenge> : <Lozenge tone="def">Zamanında</Lozenge>}
                    </li>
                  )
                })}
              </ul>
            )}
          </Section>
        )}
      </div>

      <h2 className="dash-sec">İşler</h2>
      <Card aria-label="İş istatistikleri">
        <ul className="dash-list" aria-label="Durum grubuna göre işler">
          {Object.entries(GROUP_LABEL).map(([k, label]) => (
            <li key={k}><div className="t"><Link to={`/isler?p=${projectId}&f.group=${k}`}>{label}</Link></div><span className="dash-time">{stats.groups[k] ?? 0}</span></li>
          ))}
        </ul>
        <p className="m subtle">
          <Link to={`/isler?p=${projectId}&f.assignee=ceo`}>Bana atanmış {stats.mine}</Link> · <Link to={`/isler?p=${projectId}&f.status=blocked`}>Engelli {stats.blocked}</Link> · <Link to={`/isler?p=${projectId}&qk=overdue`}>Geciken {stats.overdue}</Link>
        </p>
        {cycle ? (
          <div>
            <div className="m subtle">Aktif cycle: <Link to={`/isler/cycle?p=${projectId}`}>{cycle.name}</Link> · {cycleDone}/{cycleIssues.length} iş · %{cyclePct} · bitiş <RelativeTime value={cycle.end} /></div>
            <Bar value={cyclePct} label={`${cycle.name} ilerleme`} />
          </div>
        ) : <p className="m subtle">Aktif cycle yok.</p>}
      </Card>

      <h2 className="dash-sec">Neden zinciri</h2>
      <Card>
        <nav className="dash-chain" aria-label="Neden zinciri özeti">
          {chain.map((c, i) => (
            <span key={c.to} style={{ display: 'contents' }}>
              <Link className="step" to={c.to}><b>{c.n}</b><span>{c.label}</span></Link>
              {i < chain.length - 1 && <span className="arr" aria-hidden="true">→</span>}
            </span>
          ))}
        </nav>
      </Card>

      <div className="dash-grid dash-2" style={{ marginTop: 24 }}>
        <Section id="o-b" title="Bekleyenler" count={openQ.length + pend.length + wait.length} tone="w">
          {openQ.length + pend.length + wait.length === 0 ? <p className="subtle">Bu projede bekleyen yok.</p> : (
            <ul className="dash-list">
              {openQ.map((q) => <li key={q.id}><div className="t"><Link to={`/sorular/${q.id}?p=${projectId}`}>{q.key} · {q.title}</Link><div className="m">Soru</div></div></li>)}
              {pend.map((a) => <li key={a.id}><div className="t"><Link to={a.specId ? `/specler/${a.specId}?p=${projectId}` : '/onaylar'}>{a.title}</Link><div className="m">Onay</div></div></li>)}
              {wait.map((w) => <li key={w.id}><div className="t"><Link to={w.to}>{w.title}</Link><div className="m">{KIND_LABEL[w.kind]}</div></div></li>)}
            </ul>
          )}
        </Section>
        <Section id="o-h" title="Son hareketler"><ActivityFeed items={activity} /></Section>
      </div>
    </>
  )
}

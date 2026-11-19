import { Link, useParams } from 'react-router-dom'
import { Card, EmptyState, Lozenge, PageHeader, RelativeTime } from '../../ui'
import { useCustomerView, useProject } from '../../data'
import { GROUP_LABEL, KIND_LABEL } from './mocks'
import { useOverviewData } from './overviewData'
import { ActivityFeed, Bar, Section } from './parts'
import './dashboard.css'

const PHASE_STATUS = { planned: 'Planlı', active: 'Sürüyor', done: 'Bitti' } as const
const PHASE_TONE = { planned: 'def', active: 'prog', done: 'done' } as const

export function OverviewPage() {
  const { projectId = '' } = useParams()
  const project = useProject(projectId)
  const cv = useCustomerView()
  const o = useOverviewData(projectId)
  const { phases, openQ, pend, wait, activity, cycle } = o
  if (!project) return null
  const q = `?p=${projectId}`

  const chain = [
    { label: 'Amaç', n: o.chain.goals, to: `/projeler/${projectId}?t=amac` },
    { label: 'İsterler', n: o.chain.requirements, to: `/isterler${q}` },
    { label: 'Sorular', n: o.chain.questions, to: `/sorular${q}` },
    { label: 'Kararlar', n: o.chain.decisions, to: `/kararlar${q}` },
    { label: "Spec'ler", n: o.chain.specs, to: `/specler${q}` },
    { label: 'İşler', n: o.chain.issues, to: `/isler${q}` },
    { label: 'Teslimler', n: o.chain.deliveries, to: `/teslimler${q}` },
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
                {phases.map((f) => (
                  <li key={f.id}>
                    <div className="t"><b>{f.key} · {f.title}</b><div className="m">{f.workPackages} iş paketi · {f.done}/{f.total} görev bitti</div></div>
                    {f.late > 0 ? <Lozenge tone="err">{f.late} gecikmiş</Lozenge> : <Lozenge tone="def">Zamanında</Lozenge>}
                  </li>
                ))}
              </ul>
            )}
          </Section>
        )}
      </div>

      <h2 className="dash-sec">İşler</h2>
      <Card aria-label="İş istatistikleri">
        <ul className="dash-list" aria-label="Durum grubuna göre işler">
          {Object.entries(GROUP_LABEL).map(([k, label]) => (
            <li key={k}><div className="t"><Link to={`/isler?p=${projectId}&f.group=${k}`}>{label}</Link></div><span className="dash-time">{o.groups[k] ?? 0}</span></li>
          ))}
        </ul>
        <p className="m subtle">
          <Link to={`/isler?p=${projectId}&f.assignee=ceo`}>Bana atanmış {o.mine}</Link> · <Link to={`/isler?p=${projectId}&f.status=blocked`}>Engelli {o.blocked}</Link> · <Link to={`/isler?p=${projectId}&qk=overdue`}>Geciken {o.overdue}</Link>
        </p>
        {cycle ? (
          <div>
            <div className="m subtle">Aktif cycle: <Link to={`/isler/cycle?p=${projectId}`}>{cycle.name}</Link> · {cycle.done}/{cycle.total} iş · %{cycle.pct} · bitiş <RelativeTime value={cycle.end} /></div>
            <Bar value={cycle.pct} label={`${cycle.name} ilerleme`} />
          </div>
        ) : <p className="m subtle">Aktif cycle yok.</p>}
      </Card>

      <h2 className="dash-sec">Neden zinciri</h2>
      <Card>
        <nav className="dash-chain" aria-label="Neden zinciri özeti">
          {chain.map((c, i) => (
            <span key={c.to} className="u-display-contents">
              <Link className="step" to={c.to}><b>{c.n}</b><span>{c.label}</span></Link>
              {i < chain.length - 1 && <span className="arr" aria-hidden="true">→</span>}
            </span>
          ))}
        </nav>
      </Card>

      <div className="dash-grid dash-2 u-margin-top-24">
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

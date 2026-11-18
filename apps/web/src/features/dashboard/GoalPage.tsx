import { useMemo } from 'react'
import { Link, useParams } from 'react-router-dom'
import { TriangleAlert } from 'lucide-react'
import { Card, EmptyState, Lozenge, PageHeader } from '../../ui'
import { useProjectRecords, visibleRecords } from '../../mocks/selectors'
import { useStore } from '../../mocks/store'
import './dashboard.css'

const REQ_STATUS = { new: 'Yeni', planned: 'Planlandı', in_progress: 'Sürüyor', delivered: 'Teslim edildi', rejected: 'Reddedildi' } as const
const REQ_TONE = { new: 'q', planned: 'def', in_progress: 'prog', delivered: 'done', rejected: 'err' } as const

export function GoalPage() {
  const { projectId = '' } = useParams()
  const reqs = useProjectRecords('requirements', projectId)
  const goal = useGoal(projectId)[0]
  const byObjective = useMemo(() => {
    const m = new Map<number, typeof reqs>()
    const loose: typeof reqs = []
    for (const r of reqs) {
      const i = r.goalId ? r.objectiveId : null
      if (i === null) loose.push(r)
      else m.set(i, [...(m.get(i) ?? []), r])
    }
    return { m, loose }
  }, [reqs])

  const crumbs = [{ label: 'Projeler', to: '/projeler' }, { label: projectId.toUpperCase(), to: `/projeler/${projectId}` }, { label: 'Amaç' }]
  if (!goal) return (<><PageHeader crumbs={crumbs} title="Amaç" /><EmptyState title="Amaç yazılmamış" description="Müşteri görünümünde yalnız müşteriye açık amaç gösterilir." /></>)
  return (
    <>
      <PageHeader crumbs={crumbs} title="Amaç" description={goal.purpose} />
      {byObjective.loose.length > 0 && (
        <div className="dash-warn" role="alert"><TriangleAlert size={16} strokeWidth={1.75} aria-hidden="true" /><div><b>Hedefe bağlanmamış {byObjective.loose.length} ister var.</b> Her ister bir hedefe bağlanmalı: {byObjective.loose.map((r) => r.key).join(', ')}.</div></div>
      )}
      <div className="dash-grid dash-2">
        <Card aria-labelledby="g-h">
          <h2 id="g-h" className="dash-card-h" style={{ fontSize: 14 }}>Hedefler ve bağlı isterler</h2>
          {goal.objectives.map((o, i) => {
            const rs = byObjective.m.get(i) ?? []
            return (
              <section className="dash-obj" key={o} aria-label={o}>
                <h3>{i + 1}. {o}</h3>
                {rs.length === 0 ? <p className="subtle m">Bağlı ister yok.</p> : (
                  <ul className="dash-list">{rs.map((r) => <li key={r.id}><div className="t"><Link to={`/isterler?p=${projectId}`}>{r.key} · {r.title}</Link></div><Lozenge tone={REQ_TONE[r.status]}>{REQ_STATUS[r.status]}</Lozenge></li>)}</ul>
                )}
              </section>
            )
          })}
        </Card>
        <div className="dash-grid">
          <Card aria-labelledby="g-p"><h2 id="g-p" className="dash-card-h" style={{ fontSize: 14 }}>İlkeler</h2><ul>{goal.principles.map((x) => <li key={x}>{x}</li>)}</ul></Card>
          <Card aria-labelledby="g-s"><h2 id="g-s" className="dash-card-h" style={{ fontSize: 14 }}>Başarı ölçütleri</h2><ul>{goal.successCriteria.map((x) => <li key={x}>{x}</li>)}</ul></Card>
        </div>
      </div>
    </>
  )
}

function useGoal(projectId: string) {
  const all = useStore((s) => s.goals)
  const cv = useStore((s) => s.customerView)
  return useMemo(() => visibleRecords(all.filter((g) => g.projectId === projectId), cv), [all, projectId, cv])
}

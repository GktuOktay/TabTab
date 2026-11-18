import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Bell, CircleHelp, ClipboardList, OctagonAlert, ShieldCheck, TimerOff, type LucideIcon } from 'lucide-react'
import { EmptyState, PageHeader, RelativeTime, Skeleton, cx } from '../../ui'
import { useActions, useAllProjects, useApprovals, useExpectations, useIssues, useNotifications, useQuestions } from '../../data'
import { ReasonModal } from '../specs/parts'
import { useScope, useScopedTo } from '../../mocks/scope'
import { isOverdue, useDashData } from './mocks'
import { ActivityFeed, ProjectDot, Section } from './parts'
import { DecisionQueue, ProjectHealth } from './DashboardPanels'
import type { QueueKind } from './queueLib'
import './dashboard.css'

type Tone = 'q' | 'w' | 'e' | 'n'

function Kpi({ label, n, tone, to, icon: Icon }: { label: string; n: number; tone: Tone; to: string; icon: LucideIcon }) {
  return (
    <Link className={cx('kpi', tone, n === 0 && 'zero')} to={to} aria-label={`${label}: ${n}`}>
      <span className="kpi-n">{n}</span>
      <span className="kpi-l"><Icon size={14} strokeWidth={1.75} aria-hidden="true" />{label}</span>
    </Link>
  )
}

const KINDS: Array<QueueKind | 'all'> = ['all', 'soru', 'onay', 'beklenen']

/** "/": Pano. KPI kartları, karar kuyruğu, proje sağlığı, ajan etkinliği, son teslimler. Kapsam ve müşteri görünümüne uyar. */
export function WaitingPage() {
  const d = useDashData()
  const { multi } = useScope()
  const to = useScopedTo()
  const { decideApproval } = useActions()
  const [params, setParams] = useSearchParams()
  const [rejectFor, setRejectFor] = useState<{ id: string; title: string } | null>(null)
  const reads = [useAllProjects(), useQuestions(), useApprovals(), useExpectations(), useIssues(), useNotifications()]
  const failed = reads.find((r) => r.status === 'error')
  const loading = reads.some((r) => r.status === 'loading')

  const raw = params.get('k')
  const filter = (KINDS as string[]).includes(raw ?? '') ? (raw as QueueKind | 'all') : 'all'
  const setFilter = (k: QueueKind | 'all') =>
    setParams((prev) => {
      const p = new URLSearchParams(prev)
      if (k === 'all') p.delete('k')
      else p.set('k', k)
      return p
    }, { replace: true })

  const unread = d.notifications.filter((n) => !n.read)
  const blocked = d.issues.filter((i) => i.status === 'blocked').length
  const overdue = d.issues.filter((i) => isOverdue(i)).length
  const delivered = [...d.deliveries].filter((x) => x.status === 'delivered').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 5)
  const description = d.customerView ? 'Müşteri görünümü: yalnız müşteriye açık kayıtlar.' : 'Karar, onay ve iş bekleyen her şey; canlı güncellenir.'

  let body: React.ReactNode
  if (failed) {
    body = <div role="alert"><EmptyState icon={OctagonAlert} title="Pano yüklenemedi" description={failed.error ?? 'Sunucuya ulaşılamadı. Biraz sonra yeniden deneyin.'} /></div>
  } else if (loading && d.projects.length === 0) {
    body = <div className="dash-skel"><Skeleton height={72} /><Skeleton lines={6} /></div>
  } else {
    body = (
      <>
        <div className="kpi-grid" role="group" aria-label="Özet sayaçları">
          <Kpi label="Açık sorular" n={d.openQuestions.length} tone="q" to={to('/sorular')} icon={CircleHelp} />
          <Kpi label="İmza/onay bekleyen" n={d.pendingApprovals.length} tone="w" to={to('/onaylar')} icon={ShieldCheck} />
          <Kpi label="Beklenenler" n={d.waiting.length} tone="e" to={to('/?k=beklenen')} icon={ClipboardList} />
          <Kpi label="Okunmamış bildirim" n={unread.length} tone="n" to={to('/bildirimler')} icon={Bell} />
          <Kpi label="Geciken işler" n={overdue} tone="e" to={to('/isler?qk=overdue')} icon={TimerOff} />
          <Kpi label="Engelli işler" n={blocked} tone="w" to={to('/isler?f.status=blocked')} icon={OctagonAlert} />
        </div>
        <div className="dash-cols">
          <DecisionQueue d={d} filter={filter} onFilter={setFilter} onReject={setRejectFor} />
          <ProjectHealth d={d} />
        </div>
        <div className="dash-grid dash-2 u-margin-top-12">
          <Section id="w-act" title="Ajan etkinliği"><ActivityFeed items={d.notifications.slice(0, 8)} empty="Etkinlik yok." badges={multi} /></Section>
          <Section id="w-dl" title="Son teslimler">
            {delivered.length === 0 ? <p className="subtle">Henüz teslim yok.</p> : (
              <ul className="dash-list">
                {delivered.map((x) => (
                  <li key={x.id}><div className="t">{multi && <ProjectDot projectId={x.projectId} />} <Link to={`/teslimler?p=${x.projectId}`}>{x.title}</Link><div className="m">{x.version} · {x.pr ?? ''}</div></div><span className="dash-time"><RelativeTime value={x.updatedAt} /></span></li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      </>
    )
  }

  return (
    <>
      <PageHeader title="Pano" description={description} />
      {body}
      <ReasonModal
        open={!!rejectFor}
        onClose={() => setRejectFor(null)}
        title={rejectFor ? `Reddet: ${rejectFor.title}` : 'Reddet'}
        label="Not (gerekçe)"
        help="Ajan bu notu görür."
        confirmLabel="Reddet"
        tone="danger"
        onSubmit={(note) => {
          if (rejectFor) void decideApproval(rejectFor.id, 'rejected', note)
        }}
      />
    </>
  )
}

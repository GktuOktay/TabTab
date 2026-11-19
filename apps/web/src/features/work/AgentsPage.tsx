import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Lock, OctagonAlert, Pause, Play } from 'lucide-react'
import { Avatar, Button, Card, DataTable, EmptyState, FilterBar, Lozenge, PageHeader, ProjectBadge, SortMenu, TabPanel, Tabs, Toggle, applyFilter, sortRows, useUrlFilter, useUrlSort, type Column, type FilterSpec, type SortOption } from '../../ui'
import { useStore } from '../../mocks/store'
import { useScope, useScopedRecords } from '../../mocks/scope'
import type { Task, WorkPackage } from '@tabtab/domain'
import type { IntakeRule, ScheduledJob } from '@tabtab/domain'
import { LANE_RULES, ROLE_LABEL, agentSpend, fmtMinutes } from './mocks'
import { STAGES, agentLane, stageOf } from './model'
import './work.css'

export function AgentsPage() {
  const customerView = useStore((s) => s.customerView)
  const [tab, setTab] = useState('masa')
  return (
    <>
      <PageHeader crumbs={[{ label: 'Çalışma' }, { label: 'Ajanlar' }]} title="Ajanlar" description="Ajanlar tüm projelerde ortaktır; masa ve aşama panosu kapsamdaki projelerin işlerini gösterir." actions={<Link className="btn" to="/ajanlar/karne">Ajan karnesi</Link>} />
      {customerView ? (
        <EmptyState title="Ajan ekranı müşteri görünümünde gizli" description="Müşteri görünümünü kapatınca ajan masası ve aşama panosu görünür." />
      ) : (
        <>
          <Tabs
            aria-label="Ajan görünümleri"
            idPrefix="ajan"
            value={tab}
            onChange={setTab}
            items={[
              { id: 'masa', label: 'Ajan masası' },
              { id: 'asama', label: 'Aşama panosu' },
              { id: 'zaman', label: 'Zamanlanmış işler' },
              { id: 'alim', label: 'İş alım kuralları' },
            ]}
          />
          <div className="u-margin-top-16">
            <TabPanel idPrefix="ajan" id="masa" value={tab}>
              <Desk />
            </TabPanel>
            <TabPanel idPrefix="ajan" id="asama" value={tab}>
              <StageBoard />
            </TabPanel>
            <TabPanel idPrefix="ajan" id="zaman" value={tab}>
              <Schedules />
            </TabPanel>
            <TabPanel idPrefix="ajan" id="alim" value={tab}>
              <Intake />
            </TabPanel>
          </div>
        </>
      )}
    </>
  )
}

function Desk() {
  const agents = useStore((s) => s.agents)
  const tasks = useScopedRecords('issues') as Task[]
  const allTasks = useStore((s) => s.issues)
  const specs = useStore((s) => s.specs)
  const toggle = useStore((s) => s.toggleAgentPause)
  const { projects, multi } = useScope()
  return (
    <div className="wk-agents">
      {agents.map((a) => {
        const isPaused = a.paused
        const current = tasks.find((t) => t.id === a.currentTaskId)
        const outside = !current && a.currentTaskId ? allTasks.find((t) => t.id === a.currentTaskId) : undefined
        const project = current ? projects.find((p) => p.id === current.projectId) : undefined
        const open = tasks.filter((t) => t.assignees.includes(a.id) && t.status !== 'done' && t.status !== 'canceled').length
        return (
          <Card key={a.id} className="wk-agent" aria-label={ROLE_LABEL[a.role]}>
            <div className="wk-agent-head">
              <Avatar label={a.short} color={a.color} title={ROLE_LABEL[a.role]} />
              <div className="u-flex-1_min-width-0">
                <strong>{ROLE_LABEL[a.role]}</strong>
                <div className="wk-note">{a.role}</div>
              </div>
              {isPaused ? <Lozenge tone="warn">Duraklatıldı</Lozenge> : <Lozenge tone={a.status === 'working' ? 'prog' : a.status === 'stuck' ? 'err' : 'def'}>{a.status === 'working' ? 'Çalışıyor' : a.status === 'stuck' ? 'Takıldı' : 'Boşta'}</Lozenge>}
            </div>
            <dl className="wk-dl">
              <dt>Şu anki iş</dt>
              <dd>
                {current ? (
                  <span className="wk-cur">
                    {(multi || !project) && project && <ProjectBadge short={project.short} color={project.color} size="sm" />}
                    <Link to={`/isler/${current.id}`}>
                      {current.key} · {current.title}
                    </Link>
                  </span>
                ) : outside ? (
                  <span className="wk-note">Kapsam dışı bir projede çalışıyor</span>
                ) : (
                  (a.currentLabel ?? '—')
                )}
              </dd>
              <dt>Açık işleri</dt>
              <dd>{open}</dd>
              <dt>Lane</dt>
              <dd>{agentLane(a, allTasks, specs)}</dd>
              <dt>Süre</dt>
              <dd>{fmtMinutes(a.minutes)}</dd>
              <dt>Harcama</dt>
              <dd>${agentSpend(a).toFixed(2)}</dd>
            </dl>
            <Button size="sm" onClick={() => toggle(a.id)} aria-label={`${ROLE_LABEL[a.role]} ${isPaused ? 'devam ettir' : 'duraklat'}`}>
              {isPaused ? <Play size={14} strokeWidth={1.75} aria-hidden="true" /> : <Pause size={14} strokeWidth={1.75} aria-hidden="true" />} {isPaused ? 'Devam' : 'Duraklat'}
            </Button>
          </Card>
        )
      })}
    </div>
  )
}

const WP_SORTS: SortOption[] = [
  { key: 'updated', label: 'Güncellenme' },
  { key: 'created', label: 'Oluşturma' },
  { key: 'name', label: 'Ad' },
]
const WP_SPEC: FilterSpec<WorkPackage> = {
  search: (w) => `${w.key} ${w.title}`,
  facets: { project: (w) => w.projectId },
  date: (w) => w.updatedAt,
}

function StageBoard() {
  const allWps = useScopedRecords('workPackages') as WorkPackage[]
  const tasks = useScopedRecords('issues') as Task[]
  const specs = useStore((s) => s.specs)
  const deliveries = useScopedRecords('deliveries')
  const togglePk = useStore((s) => s.toggleWorkPackagePause)
  const { projects, multi } = useScope()
  const [filter, setFilter] = useUrlFilter()
  const [sort, setSort] = useUrlSort(undefined, WP_SORTS.map((o) => o.key))
  const wps = useMemo(() => sortRows(applyFilter(allWps, filter, WP_SPEC), sort, { updated: (w) => w.updatedAt, created: (w) => w.createdAt, name: (w) => w.title }), [allWps, filter, sort])
  const infos = wps.map((w) => ({ w, info: stageOf(w, tasks, specs, deliveries) }))
  const projectOf = (id: string) => projects.find((p) => p.id === id)
  if (allWps.length === 0) return <EmptyState title="İş paketi yok" description="Spec imzalanınca iş paketleri açılır." />
  return (
    <>
      <FilterBar value={filter} onChange={setFilter} projects={projects} searchLabel="İş paketi ara" sort={<SortMenu value={sort} onChange={setSort} options={WP_SORTS} />} />
      <p className="wk-note">Aşama, iş paketinin spec ve görev durumundan türetilir. Atlanan zorunlu adım kırmızı görünür.</p>
      <div className="wk-stages" role="group" aria-label="Aşama panosu">
        {STAGES.map((st) => {
          const here = infos.filter((x) => x.info.stage === st.id)
          return (
            <section className="wk-stage" key={st.id} aria-label={st.label}>
              <h3>
                <span>{st.label}</span>
                <span aria-label={`${here.length} iş paketi`}>{here.length}</span>
              </h3>
              <div className="wk-cards">
                {here.map(({ w, info }) => {
                  const isPaused = w.paused
                  return (
                    <div key={w.id} className={`wk-card u-cursor-default${isPaused ? ' paused' : ''}`}>
                      <span className="wk-key">
                        {multi && projectOf(w.projectId) && <ProjectBadge short={projectOf(w.projectId)!.short} color={projectOf(w.projectId)!.color} size="sm" />} {w.key}
                      </span>
                      <span className="wk-card-title">{w.title}</span>
                      <div className="wk-card-meta">
                        {info.lane && <Lozenge>Lane {info.lane}</Lozenge>}
                        <span>
                          {info.doneCount}/{info.taskCount} görev
                        </span>
                        {isPaused && <Lozenge tone="warn">Duraklatıldı</Lozenge>}
                      </div>
                      {info.skipped.map((s) => (
                        <div className="wk-skip" key={s} role="alert">
                          <OctagonAlert size={14} strokeWidth={1.75} aria-hidden="true" />
                          <span>Atlandı: {s}</span>
                        </div>
                      ))}
                      <Button size="sm" onClick={() => togglePk(w.id)} aria-label={`${w.key} ${isPaused ? 'devam ettir' : 'duraklat'}`}>
                        {isPaused ? <Play size={14} strokeWidth={1.75} aria-hidden="true" /> : <Pause size={14} strokeWidth={1.75} aria-hidden="true" />} {isPaused ? 'Devam' : 'Duraklat'}
                      </Button>
                    </div>
                  )
                })}
              </div>
            </section>
          )
        })}
      </div>
    </>
  )
}

function Schedules() {
  const jobs = useStore((s) => s.work.jobs)
  const setJob = useStore((s) => s.setJobEnabled)
  const agents = useStore((s) => s.agents)
  const cols: Column<ScheduledJob>[] = [
    { key: 'title', header: 'İş', render: (j) => j.title, sortValue: (j) => j.title },
    { key: 'agent', header: 'Ajan', render: (j) => ROLE_LABEL[agents.find((a) => a.id === j.agentId)!.role], hideOnSmall: true },
    { key: 'rule', header: 'Zamanlama', render: (j) => j.rule },
    { key: 'next', header: 'Sonraki', render: (j) => j.next, hideOnSmall: true },
    { key: 'on', header: 'Açık', render: (j) => <Toggle checked={j.enabled} onChange={(v) => setJob(j.id, v)} aria-label={`${j.title} açık`} size="sm" /> },
  ]
  return <DataTable caption="Zamanlanmış ajan işleri" columns={cols} rows={jobs} getRowId={(j) => j.id} empty={<EmptyState title="Zamanlanmış iş yok" description="Haftalık rapor gibi işler burada tanımlanır." />} />
}

function Intake() {
  const auto = useStore((s) => s.work.autoIntake)
  const setAuto = useStore((s) => s.setAutoIntake)
  const rules = useStore((s) => s.work.intake)
  const setIntake = useStore((s) => s.setIntakeRule)
  const tasks = useScopedRecords('issues') as Task[]
  const agents = useStore((s) => s.agents)
  const { projects, multi } = useScope()
  const locks = tasks.filter((t) => t.assignees[0] && (t.status === 'doing' || t.status === 'review' || t.status === 'blocked'))
  const cols: Column<IntakeRule>[] = [
    { key: 'role', header: 'Birim', render: (r) => ROLE_LABEL[r.role] },
    { key: 'lanes', header: 'Lane', render: (r) => r.lanes },
    { key: 'note', header: 'Ne zaman alır', render: (r) => r.note, hideOnSmall: true },
    { key: 'on', header: 'Otomatik', render: (r) => <Toggle checked={auto && r.enabled} disabled={!auto} onChange={(v) => setIntake(r.role, v)} aria-label={`${ROLE_LABEL[r.role]} otomatik iş alımı`} size="sm" /> },
  ]
  const lockCols: Column<Task>[] = [
    ...(multi
      ? [{ key: 'project', header: 'Proje', width: 90, render: (t: Task) => { const p = projects.find((x) => x.id === t.projectId); return p ? <ProjectBadge short={p.short} color={p.color} /> : null } } satisfies Column<Task>]
      : []),
    {
      key: 'key',
      header: 'İş',
      render: (t) => (
        <Link to={`/isler/${t.id}`}>
          {t.key} · {t.title}
        </Link>
      ),
    },
    {
      key: 'lock',
      header: 'Kilit',
      render: (t) => (
        <span className="u-display-inline-flex_gap-4_align-items-center">
          <Lock size={14} strokeWidth={1.75} aria-hidden="true" /> {ROLE_LABEL[agents.find((a) => a.id === t.assignees[0])!.role]}
        </span>
      ),
    },
  ]
  const laneCols: Column<(typeof LANE_RULES)[number]>[] = [
    { key: 'lane', header: 'Lane', render: (l) => l.lane },
    { key: 'gates', header: 'Kapılar', render: (l) => l.gates },
    { key: 'who', header: 'Kim', render: (l) => l.who, hideOnSmall: true },
  ]
  return (
    <>
      <Toggle checked={auto} onChange={setAuto} label="Otomatik iş alımı" />
      <p className="wk-note">İş Yapılacak'a geçince uygun birim işi kendisi alır. Bir işi aynı anda iki ajan alamaz (kilit).</p>
      <DataTable caption="İş alım kuralları" columns={cols} rows={rules} getRowId={(r) => r.role} />
      <div className="wk-sec">Kilitli işler</div>
      <DataTable caption="Kilitli işler" columns={lockCols} rows={locks} getRowId={(t) => t.id} empty={<EmptyState title="Kilitli iş yok" />} />
      <div className="wk-sec">Lane kuralları</div>
      <DataTable caption="Lane kuralları" columns={laneCols} rows={LANE_RULES} getRowId={(l) => l.lane} />
    </>
  )
}

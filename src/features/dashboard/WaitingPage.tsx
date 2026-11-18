import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Button, DataTable, FilterBar, Lozenge, PageHeader, RelativeTime, SortMenu, applyFilter, sortRows, useUrlFilter, useUrlSort, type Column, type FacetDef, type FilterSpec } from '../../ui'
import { useStore } from '../../mocks/store'
import { ReasonModal } from '../specs/parts'
import { useScope, useScopedTo } from '../../mocks/scope'
import type { Project } from '../../mocks/types'
import { KIND_LABEL, PROJECT_STATUS, isMine, isOverdue, projectSummary, useDashData } from './mocks'
import { ActivityFeed, Bar, DoneButton, ProjectDot, Section } from './parts'
import './dashboard.css'

type Row = Project & { sum: ReturnType<typeof projectSummary> }

const SPEC: FilterSpec<Row> = { search: (r) => `${r.title} ${r.description}`, facets: { status: (r) => r.status, project: (r) => r.id } }
const FACETS: FacetDef[] = [{ key: 'status', label: 'Durum', options: Object.entries(PROJECT_STATUS).map(([value, label]) => ({ value, label })) }]
const ACC = {
  updated: (r: Row) => r.updatedAt,
  created: (r: Row) => r.createdAt,
  due: (r: Row) => r.sum.phase?.end,
  priority: (r: Row) => r.sum.maxRisk,
  name: (r: Row) => r.title,
}

export function WaitingPage() {
  const d = useDashData()
  const { multi, projects } = useScope()
  const to = useScopedTo()
  const nav = useNavigate()
  const phases = useStore((s) => s.phases)
  const answerQuestion = useStore((s) => s.answerQuestion)
  const decideApproval = useStore((s) => s.decideApproval)
  const [filter, setFilter] = useUrlFilter()
  const [sort, setSort] = useUrlSort()
  const [rejectFor, setRejectFor] = useState<{ id: string; title: string } | null>(null)

  const rows = useMemo<Row[]>(() => d.projects.map((p) => ({ ...p, sum: projectSummary(p, d, phases) })), [d, phases])
  const shown = useMemo(() => sortRows(applyFilter(rows, filter, SPEC), sort, ACC), [rows, filter, sort])
  const cols: Column<Row>[] = [
    { key: 'name', header: 'Proje', sortValue: (r) => r.title, render: (r) => (<span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}><ProjectDot projectId={r.id} /><Link to={`/projeler/${r.id}`}>{r.title}</Link></span>) },
    { key: 'due', header: 'Faz', hideOnSmall: true, sortValue: (r) => r.sum.phase?.end ?? '', render: (r) => (<div style={{ minWidth: 120 }}><div className="m subtle">{r.sum.phase?.title ?? '-'} · %{r.sum.progress}</div><Bar value={r.sum.progress} label={`${r.title} faz ilerlemesi`} /></div>) },
    { key: 'q', header: 'Açık soru', align: 'right', sortValue: (r) => r.sum.questions, render: (r) => r.sum.questions },
    { key: 'a', header: 'İmza/onay', align: 'right', sortValue: (r) => r.sum.approvals, render: (r) => r.sum.approvals },
    { key: 'priority', header: 'Risk', sortValue: (r) => r.sum.maxRisk, render: (r) => <Lozenge tone={r.sum.maxRisk >= 15 ? 'err' : r.sum.maxRisk >= 8 ? 'warn' : 'def'}>{r.sum.riskLabel}</Lozenge> },
    { key: 'updated', header: 'Güncellenme', hideOnSmall: true, sortValue: (r) => r.updatedAt, render: (r) => <RelativeTime value={r.updatedAt} /> },
  ]
  const activity = d.notifications.slice(0, 8)
  const delivered = [...d.deliveries].filter((x) => x.status === 'delivered').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 5)
  const mine = d.issues.filter(isMine)
  const blocked = d.issues.filter((i) => i.status === 'blocked')
  const overdue = d.issues.filter((i) => isOverdue(i))
  const issueLinks: Array<{ label: string; n: number; href: string }> = [
    { label: 'Bana atanmış', n: mine.length, href: to('/isler?f.assignee=ceo') },
    { label: 'Engelli', n: blocked.length, href: to('/isler?f.status=blocked') },
    { label: 'Geciken', n: overdue.length, href: to('/isler?qk=overdue') },
  ]

  return (
    <>
      <PageHeader title="Sizi bekleyenler" description={d.customerView ? 'Müşteri görünümü: yalnız müşteriye açık kayıtlar.' : 'Karar, onay ve iş bekleyen her şey; canlı güncellenir.'} />
      <div className="dash-grid dash-3">
        <Section id="w-q" title="Sorular" count={d.openQuestions.length} tone="q" actions={<Link to={to('/sorular')}>Tümü</Link>}>
          {d.openQuestions.length === 0 ? <p className="subtle">Cevap bekleyen soru yok.</p> : (
            <ul className="dash-list">
              {d.openQuestions.slice(0, 4).map((q) => (
                <li key={q.id}>
                  <div className="t">{multi && <ProjectDot projectId={q.projectId} />} <Link to={`/sorular/${q.id}?p=${q.projectId}`}>{q.key} · {q.title}</Link><div className="m">{q.askedBy} · <RelativeTime value={q.createdAt} /></div></div>
                  <div className="dash-acts">
                    {q.recommendedOptionId && <Button size="sm" aria-label={`${q.key} için öneriyi seç`} onClick={() => answerQuestion(q.id, { optionId: q.recommendedOptionId })}>Öneriyi seç</Button>}
                    <Button size="sm" variant="subtle" onClick={() => nav(`/sorular/${q.id}?p=${q.projectId}`)}>Aç</Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section id="w-a" title="Onaylar" count={d.pendingApprovals.length} tone="w" actions={<Link to={to('/onaylar')}>Tümü</Link>}>
          {d.pendingApprovals.length === 0 ? <p className="subtle">Bekleyen onay yok.</p> : (
            <ul className="dash-list">
              {d.pendingApprovals.slice(0, 4).map((a) => (
                <li key={a.id}>
                  <div className="t">{multi && <ProjectDot projectId={a.projectId} />} <Link to={to('/onaylar')}>{a.title}</Link><div className="m">{a.type} · {a.reversible ? 'geri alınabilir' : 'geri alınamaz'}</div></div>
                  <div className="dash-acts">
                    {a.type === 'imza' && a.specId ? (
                      <Button size="sm" variant="warn" onClick={() => nav(`/specler/${a.specId}?p=${a.projectId}`)}>İncele ve imzala</Button>
                    ) : (
                      <>
                        <Button size="sm" variant="primary" aria-label={`${a.title} onayla`} onClick={() => decideApproval(a.id, 'approved')}>Onayla</Button>
                        <Button size="sm" aria-label={`${a.title} reddet`} onClick={() => setRejectFor({ id: a.id, title: a.title })}>Reddet</Button>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section id="w-b" title="Beklenenler" count={d.waiting.length} tone="e">
          {d.waiting.length === 0 ? <p className="subtle">Sizden beklenen iş yok.</p> : (
            <ul className="dash-list">
              {d.waiting.slice(0, 4).map((w) => (
                <li key={w.id}>
                  <div className="t">{multi && <ProjectDot projectId={w.projectId} />} <Link to={w.to}>{w.title}</Link><div className="m">{KIND_LABEL[w.kind]} · {w.hint}</div></div>
                  <div className="dash-acts">
                    <DoneButton e={w} />
                    <Button size="sm" variant="subtle" onClick={() => nav(w.to)}>Aç</Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      <div className="dash-grid dash-2" style={{ marginTop: 12 }}>
        <Section id="w-n" title="Bildirimler" count={d.notifications.filter((n) => !n.read).length} tone="n" actions={<Link to={to('/bildirimler')}>Tümü</Link>}>
          <ActivityFeed items={d.notifications.filter((n) => !n.read).slice(0, 4)} empty="Okunmamış bildirim yok." badges={multi} />
        </Section>
        <Section id="w-i" title="İşlerim" actions={<Link to={to('/isler')}>İşler</Link>}>
          <ul className="dash-list" aria-label="İş kısayolları">
            {issueLinks.map((l) => (
              <li key={l.label}><div className="t"><Link to={l.href}>{l.label}</Link></div><span className="dash-time">{l.n}</span></li>
            ))}
          </ul>
        </Section>
      </div>

      <h2 className="dash-sec">Projelerin durumu</h2>
      <FilterBar value={filter} onChange={setFilter} facets={FACETS} projects={projects} searchLabel="Projelerde ara" sort={<SortMenu value={sort} onChange={setSort} />} />
      <div style={{ marginTop: 8 }}>
        <DataTable caption="Projelerin durumu" columns={cols} rows={shown} getRowId={(r) => r.id} totalCount={rows.length} sort={sort} onSortChange={(s) => setSort(s)} pageSizeKey="pano-projeler" onRowClick={(r) => nav(`/projeler/${r.id}`)} empty={<p className="subtle" style={{ padding: 16 }}>Süzgece uyan proje yok.</p>} />
      </div>

      <div className="dash-grid dash-2" style={{ marginTop: 24 }}>
        <Section id="w-act" title="Ajan etkinliği"><ActivityFeed items={activity} empty="Etkinlik yok." badges={multi} /></Section>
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
      <ReasonModal
        open={!!rejectFor}
        onClose={() => setRejectFor(null)}
        title={rejectFor ? `Reddet: ${rejectFor.title}` : 'Reddet'}
        label="Not (gerekçe)"
        help="Ajan bu notu görür."
        confirmLabel="Reddet"
        tone="danger"
        onSubmit={(note) => {
          if (rejectFor) decideApproval(rejectFor.id, 'rejected', note)
        }}
      />
    </>
  )
}

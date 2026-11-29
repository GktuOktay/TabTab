import { useMemo } from 'react'
import { ChevronsLeft, ChevronsRight, MessageSquare } from 'lucide-react'
import type { Issue } from '@tabtab/domain'
import { issueSortKey } from '@tabtab/domain'
import { Button } from '../../../ui'
import { dyn } from '../../../ui/dyn'
import { useGit } from '../../../data'
import { useScope } from '../../../mocks/scope'
import { pullRequestsOfIssue } from '../../../mocks/selectors'
import { ClaimBadge } from '../../work/ClaimBadge'
import { groupIssues, type Group } from '../model'
import { SubChip, type ViewProps } from '../cards'
import { KbAssigneeChip, KbCycleChip, KbDateChip, KbLabelsChip, KbModuleChip, KbPriorityChip, KbStateChip, StateIcon } from './chips'
import { useKanbanPrefs, wipExceeded } from './prefs'
import './kanban.css'

// Salt okunur Kanban: sabit genişlikli sütunlar, sütun içi bağımsız kaydırma, yüzme şeritleri. İnsan kartı taşımaz,
// iş eklemez, WIP sınırı değiştirmez; bunları ajanlar MCP üzerinden yapar. Sütun daraltma yalnız görünüm tercihidir.

const sortedByKey = (items: Issue[]): Issue[] => [...items].sort((a, b) => (issueSortKey(a) < issueSortKey(b) ? -1 : issueSortKey(a) > issueSortKey(b) ? 1 : a.sequence - b.sequence))

interface Col extends Group {
  items: Issue[]
}
interface Lane {
  id: string
  label: string
  cols: Col[]
}

const CI_LABEL = { passed: 'Geçti', failed: 'Kaldı', running: 'Çalışıyor', none: '' } as const
const CI_TONE = { passed: 'done', failed: 'err', running: 'prog', none: 'def' } as const

export function KanbanView(v: ViewProps) {
  const { ctx, display } = v
  const scope = useScope()
  const git = useGit()
  const prefs = useKanbanPrefs()
  // WIP sınırı proje durumuna aittir: yalnız tek proje kapsamında (ve durum sütunlarında) gösterilir.
  const soleProject = scope.projects.length === 1 ? scope.projects[0]!.id : null
  const scopeKey = soleProject ?? 'all'

  const swim = display.subGroup !== 'none' && display.subGroup !== display.group
  const lanes = useMemo<Lane[]>(() => {
    const laneGroups: Group[] = swim ? groupIssues(v.issues, display.subGroup, ctx) : [{ id: 'all', label: '', items: v.issues }]
    return laneGroups.map((l) => ({
      id: l.id,
      label: l.label,
      cols: groupIssues(l.items, display.group, ctx, true).map((c) => ({ ...c, items: sortedByKey(c.items) })),
    }))
  }, [v.issues, ctx, display.group, display.subGroup, swim])

  const ci = useMemo(() => {
    const m = new Map<string, keyof typeof CI_LABEL>()
    for (const i of v.issues) {
      const pr = pullRequestsOfIssue(git.pullRequests, i.key)[0]
      if (pr && pr.ciStatus !== 'none') m.set(i.id, pr.ciStatus)
    }
    return m
  }, [v.issues, git.pullRequests])

  return (
    <div className="kb">
      <div className="kb-scroll">
        {lanes.map((lane) => (
          <section key={lane.id} className={`kb-lane${swim ? ' multi' : ''}`} aria-label={swim ? lane.label : 'Kanban panosu'}>
            {swim && (
              <h3 className="kb-lanehead">
                {lane.label} <span className="is-count">{lane.cols.reduce((n, c) => n + c.items.length, 0)}</span>
              </h3>
            )}
            <div className="kb-cols">
              {lane.cols.map((c) => {
                const ckey = `${lane.id}:${c.id}`
                const st = display.group === 'state' && soleProject ? ctx.states.find((s) => s.slug === c.id && s.projectId === soleProject) : undefined
                const limit = st?.wipLimit ?? undefined
                const total = v.colTotals && !swim ? (v.colTotals[c.id] ?? c.items.length) : c.items.length
                const over = wipExceeded(total, limit)
                const collapsed = !!prefs.collapsed[`${scopeKey}:${c.id}`]
                const stIcon = display.group === 'state' ? ctx.states.find((s) => s.slug === c.id) : undefined
                const rows = c.items.map((i) => (
                  <article key={i.id} className="kb-card ro" data-kb-card={i.id} data-issue={i.id} tabIndex={0} role="group" aria-label={`${i.key} ${i.title}`} onKeyDown={(e) => { if (e.target === e.currentTarget && e.key === 'Enter') { e.preventDefault(); v.onOpen(i.id) } }} onClick={(e) => { if ((e.target as HTMLElement).closest('button,a')) return; v.onOpen(i.id) }}>
                    <div className="kb-card-top">
                      <span className="is-key kb-key">{i.key}</span>
                      <ClaimBadge issueId={i.id} />
                      <span className="u-flex-1" />
                      {ci.has(i.id) && <span className={`loz ${CI_TONE[ci.get(i.id)!]}`} data-testid="kb-ci">CI: {CI_LABEL[ci.get(i.id)!]}</span>}
                      {(i.commentCount ?? i.comments.length) > 0 && (
                        <span className="kb-cm" title="Yorumlar">
                          <MessageSquare size={12} strokeWidth={1.75} aria-hidden="true" />
                          {i.commentCount ?? i.comments.length}
                        </span>
                      )}
                    </div>
                    <div className="kb-card-title">{i.title}</div>
                    <KbChips issue={i} v={v} />
                  </article>
                ))
                return (
                  <section
                    key={ckey}
                    className={`kb-col${collapsed ? ' collapsed' : ''}${over ? ' wip-over' : ''}`}
                    data-kb-col={collapsed ? undefined : c.id}
                    data-kb-lane={lane.id}
                    aria-label={`${swim ? `${lane.label}: ` : ''}${c.label || 'Tüm işler'}`}
                  >
                    <header className="kb-colhead">
                      {stIcon ? <StateIcon group={stIcon.group} color={stIcon.color} /> : c.color ? <span className="is-dot dv-bg" ref={dyn({ '--dv-bg': c.color })} aria-hidden="true" /> : null}
                      <strong className="kb-colname">{c.label || 'Tüm işler'}</strong>
                      <span className={`is-count kb-count${over ? ' over' : ''}`} title={limit ? `WIP sınırı ${limit}` : undefined}>
                        {limit ? `${total}/${limit}` : total}
                        {over && <span className="sr-only"> (WIP sınırı aşıldı)</span>}
                      </span>
                      <span className="u-flex-1" />
                      <Button size="sm" variant="subtle" icon aria-label={`${c.label} sütununu ${collapsed ? 'aç' : 'daralt'}`} aria-expanded={!collapsed} onClick={() => prefs.toggleCollapsed(`${scopeKey}:${c.id}`)}>
                        {collapsed ? <ChevronsRight size={14} strokeWidth={1.75} aria-hidden="true" /> : <ChevronsLeft size={14} strokeWidth={1.75} aria-hidden="true" />}
                      </Button>
                    </header>
                    {!collapsed && (
                      <>
                        {over && <p className="kb-wipmsg" role="status">WIP sınırı aşıldı: {total} / {limit}</p>}
                        <div className="kb-cards">
                          {rows}
                          {c.items.length === 0 && <p className="kb-empty subtle small">İş yok</p>}
                          {v.colTotals && v.onMoreCol && !swim && c.items.length < (v.colTotals[c.id] ?? 0) && (
                            <Button size="sm" variant="subtle" onClick={() => v.onMoreCol?.(c.id)} aria-label={`${c.label} sütununda daha fazla iş göster`}>
                              Daha fazla ({(v.colTotals[c.id] ?? 0) - c.items.length})
                            </Button>
                          )}
                        </div>
                      </>
                    )}
                    {collapsed && <span className="kb-vlabel">{c.label}</span>}
                  </section>
                )
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}

/** Kart özellik çipleri; hangilerinin görüneceği Görünüm menüsündeki "Görünen özellikler"den gelir. */
function KbChips({ issue, v }: { issue: Issue; v: ViewProps }) {
  const { ctx, display } = v
  const p = display.props
  const on = (k: (typeof p)[number]) => p.includes(k)
  const sub = v.subs.get(issue.id)
  return (
    <>
      <div className="kb-card-props">
        {on('state') && display.group !== 'state' && <span data-kb-pick="state"><KbStateChip ctx={ctx} issue={issue} /></span>}
        {on('priority') && display.group !== 'priority' && <span data-kb-pick="priority"><KbPriorityChip issue={issue} /></span>}
        {(on('start') || on('due')) && <KbDateChip issue={issue} />}
        {on('assignee') && !v.customer && display.group !== 'assignee' && <span data-kb-pick="assignee"><KbAssigneeChip ctx={ctx} issue={issue} /></span>}
        {on('module') && display.group !== 'module' && <KbModuleChip ctx={ctx} issue={issue} />}
        {on('cycle') && display.group !== 'cycle' && <KbCycleChip ctx={ctx} issue={issue} />}
        {on('labels') && display.group !== 'label' && <span data-kb-pick="labels"><KbLabelsChip ctx={ctx} issue={issue} /></span>}
        {on('sub') && <SubChip counts={sub} />}
      </div>
      {on('sub') && sub && sub[1] > 0 && (
        <div className="is-bar kb-bar" role="progressbar" aria-label={`Alt iş ilerlemesi ${sub[0]}/${sub[1]}`} aria-valuenow={Math.round((sub[0] / sub[1]) * 100)} aria-valuemin={0} aria-valuemax={100}>
          <i className="dv-w" ref={dyn({ '--dv-w': `${(sub[0] / sub[1]) * 100}%` })} />
        </div>
      )}
    </>
  )
}

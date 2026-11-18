import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Card, EmptyState, Lozenge, PageHeader, ProjectBadge } from '../../ui'
import { useScope, useScopedRecords } from '../../mocks/scope'
import { useStore } from '../../mocks/store'
import type { Cycle, Issue } from '../../mocks/types'
import { ListView } from './cards'
import { useCreateShortcut, useIssueCtx } from './hooks'
import { diffDays, subCounts, todayStr } from './model'
import { CreateIssueModal } from './CreateIssueModal'
import { IssueTabs, PeekDrawer } from './shell'
import { Burndown, Distribution, Progress, rangeLabel } from './charts'
import './issues.css'

const STATUS: Record<Cycle['status'], { label: string; tone: 'prog' | 'def' | 'done' }> = { active: { label: 'Aktif', tone: 'prog' }, upcoming: { label: 'Yaklaşan', tone: 'def' }, completed: { label: 'Tamamlandı', tone: 'done' } }

/** Cycle durumunu tarihe göre türetir (store'daki status eskiyebilir). */
const statusOf = (c: Cycle): Cycle['status'] => {
  const t = todayStr()
  return c.end < t ? 'completed' : c.start > t ? 'upcoming' : 'active'
}

export function CyclesPage() {
  const ctx = useIssueCtx()
  const scope = useScope()
  const issues = useScopedRecords('issues') as Issue[]
  const customer = useStore((s) => s.customerView)
  const [params, setParams] = useSearchParams()
  const openId = params.get('c')
  const [peek, setPeek] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  useCreateShortcut(() => setCreating(true), !customer)
  const subs = useMemo(() => subCounts(issues), [issues])
  const cycles = ctx.cycles
  const open = cycles.find((c) => c.id === openId)
  const proj = (id: string) => ctx.projects.find((p) => p.id === id)

  if (open) {
    const mine = issues.filter((i) => i.cycleId === open.id)
    const p = proj(open.projectId)
    return (
      <>
        <PageHeader
          crumbs={[{ label: 'İşler', to: '/isler' }, { label: "Cycle'lar", to: '/isler/cycle' }, { label: open.name }]}
          title={open.name}
          meta={<Lozenge tone={STATUS[statusOf(open)].tone}>{STATUS[statusOf(open)].label}</Lozenge>}
          description={`${rangeLabel(open.start, open.end)}${open.description ? ` · ${open.description}` : ''}`}
        />
        <IssueTabs active="cycles" />
        <div className="is-detailgrid">
          <Card>
            <h2 className="is-h3">İlerleme {p && ctx.multi && <ProjectBadge short={p.short} color={p.color} size="sm" />}</h2>
            <Progress done={mine.filter((i) => i.status === 'done').length} total={mine.length} />
            <Distribution issues={mine} ctx={ctx} />
          </Card>
          <Card>
            <h2 className="is-h3">Burndown</h2>
            <Burndown cycle={open} issues={mine} />
          </Card>
        </div>
        <h2 className="is-h3">İşler ({mine.length})</h2>
        {mine.length === 0 ? <EmptyState title="Bu cycle'da iş yok" description="İş oluştururken ya da satırdan Cycle seçin." /> : <ListView issues={mine} ctx={ctx} display={{ layout: 'list', group: 'state', subGroup: 'none', showSub: true, props: ['key', 'priority', 'assignee', 'due'] }} selected={[]} onSelect={() => undefined} onOpen={setPeek} subs={subs} customer={customer} onQuickAdd={() => undefined} />}
        {peek && <PeekDrawer id={peek} onClose={() => setPeek(null)} customer={customer} />}
      </>
    )
  }

  const groups: Array<[Cycle['status'], string]> = [['active', 'Aktif'], ['upcoming', 'Yaklaşan'], ['completed', 'Tamamlanan']]
  return (
    <>
      <PageHeader crumbs={[{ label: 'İşler', to: '/isler' }, { label: "Cycle'lar" }]} title="Cycle'lar" description="Haftalık dilimler: aktif, yaklaşan ve tamamlanan." />
      <IssueTabs active="cycles" />
      {cycles.length === 0 && <EmptyState title="Cycle yok" description="Kapsamdaki projelerde cycle tanımlı değil." />}
      {groups.map(([st, label]) => {
        const list = cycles.filter((c) => statusOf(c) === st)
        if (!list.length) return null
        return (
          <section key={st} className="is-sec" aria-label={`${label} cycle'lar`}>
            <h2 className="is-h3">{label} <span className="is-count">{list.length}</span></h2>
            <div className="is-cards-grid">
              {list.map((c) => {
                const mine = issues.filter((i) => i.cycleId === c.id)
                const done = mine.filter((i) => i.status === 'done').length
                const p = proj(c.projectId)
                return (
                  <Card key={c.id} className="is-cycle">
                    <div className="is-cycle-head">
                      {ctx.multi && p && <ProjectBadge short={p.short} color={p.color} size="sm" title={p.title} />}
                      <button type="button" className="is-cardlink" onClick={() => setParams((q) => { const n = new URLSearchParams(q); n.set('c', c.id); return n })} aria-label={`${c.name} cycle'ını aç`}>{c.name}</button>
                      <Lozenge tone={STATUS[st].tone}>{STATUS[st].label}</Lozenge>
                    </div>
                    <p className="subtle">{rangeLabel(c.start, c.end)}{st === 'active' ? ` · ${Math.max(0, diffDays(todayStr(), c.end))} gün kaldı` : ''}</p>
                    <Progress done={done} total={mine.length} />
                    <Distribution issues={mine} ctx={ctx} />
                  </Card>
                )
              })}
            </div>
          </section>
        )
      })}
      <CreateIssueModal open={creating} onClose={() => setCreating(false)} ctx={ctx} initial={scope.single ? { projectId: scope.single } : undefined} />
    </>
  )
}

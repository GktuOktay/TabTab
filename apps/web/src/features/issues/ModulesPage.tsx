import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Avatar, Card, EmptyState, Lozenge, PageHeader, ProjectBadge } from '../../ui'
import { useScopedRecords } from '../../mocks/scope'
import { useCustomerView } from '../../data'
import type { Issue, Module } from '@tabtab/domain'
import { ListView } from './cards'
import { useIssueCtx } from './hooks'
import { moduleIdsOf, personOf, subCounts } from './model'
import { IssueTabs, PeekDrawer } from './shell'
import { Distribution, Progress, rangeLabel } from './charts'
import './issues.css'

const STATUS: Record<Module['status'], { label: string; tone: 'prog' | 'def' | 'done' }> = { active: { label: 'Aktif', tone: 'prog' }, planned: { label: 'Planlı', tone: 'def' }, done: { label: 'Tamamlandı', tone: 'done' } }

export function ModulesPage() {
  const ctx = useIssueCtx()
  const issues = useScopedRecords('issues') as Issue[]
  const customer = useCustomerView()
  const [params, setParams] = useSearchParams()
  const [peek, setPeek] = useState<string | null>(null)
  const subs = useMemo(() => subCounts(issues), [issues])
  const open = ctx.modules.find((m) => m.id === params.get('m'))
  const proj = (id: string) => ctx.projects.find((p) => p.id === id)
  const lead = (m: Module) => (m.lead ? personOf(ctx, m.lead) : null)

  if (open) {
    const mine = issues.filter((i) => moduleIdsOf(i).includes(open.id))
    const l = lead(open)
    return (
      <>
        <PageHeader
          crumbs={[{ label: 'İşler', to: '/isler' }, { label: 'Modüller', to: '/isler/moduller' }, { label: open.name }]}
          title={open.name}
          meta={<Lozenge tone={STATUS[open.status].tone}>{STATUS[open.status].label}</Lozenge>}
          description={`${rangeLabel(open.start, open.end)}${open.description ? ` · ${open.description}` : ''}`}
        />
        <IssueTabs active="modules" />
        <Card>
          <h2 className="is-h3">İlerleme {l && !customer && <span className="is-lead"><Avatar size="sm" label={l.short} color={l.color} title={l.name} /> {l.name}</span>}</h2>
          <Progress done={mine.filter((i) => i.status === 'done').length} total={mine.length} />
          <Distribution issues={mine} ctx={ctx} />
        </Card>
        <h2 className="is-h3">İşler ({mine.length})</h2>
        {mine.length === 0 ? <EmptyState title="Bu modülde iş yok" /> : <ListView issues={mine} ctx={ctx} display={{ layout: 'list', group: 'state', subGroup: 'none', showSub: true, props: ['key', 'priority', 'assignee', 'due'] }} selected={[]} onSelect={() => undefined} onOpen={setPeek} subs={subs} customer={customer} onQuickAdd={() => undefined} />}
        {peek && <PeekDrawer id={peek} onClose={() => setPeek(null)} customer={customer} />}
      </>
    )
  }
  return (
    <>
      <PageHeader crumbs={[{ label: 'İşler', to: '/isler' }, { label: 'Modüller' }]} title="Modüller" description="Fazlara karşılık gelen iş grupları." />
      <IssueTabs active="modules" />
      {ctx.modules.length === 0 && <EmptyState title="Modül yok" />}
      <div className="is-cards-grid">
        {ctx.modules.map((m) => {
          const mine = issues.filter((i) => moduleIdsOf(i).includes(m.id))
          const p = proj(m.projectId)
          const l = lead(m)
          return (
            <Card key={m.id} className="is-cycle">
              <div className="is-cycle-head">
                {ctx.multi && p && <ProjectBadge short={p.short} color={p.color} size="sm" title={p.title} />}
                <button type="button" className="is-cardlink" onClick={() => setParams((q) => { const n = new URLSearchParams(q); n.set('m', m.id); return n })} aria-label={`${m.name} modülünü aç`}>{m.name}</button>
                <Lozenge tone={STATUS[m.status].tone}>{STATUS[m.status].label}</Lozenge>
              </div>
              <p className="subtle">{rangeLabel(m.start, m.end)}</p>
              {l && !customer && <p className="is-lead"><Avatar size="sm" label={l.short} color={l.color} title={l.name} /> {l.name}</p>}
              <Progress done={mine.filter((i) => i.status === 'done').length} total={mine.length} />
              <Distribution issues={mine} ctx={ctx} />
            </Card>
          )
        })}
      </div>
    </>
  )
}

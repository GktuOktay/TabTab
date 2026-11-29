import { Link, useNavigate } from 'react-router-dom'
import { Maximize2 } from 'lucide-react'
import { Drawer, Tabs, buttonClass } from '../../ui'
import { useScopedTo } from '../../mocks/scope'
import { useIssue } from '../../data'
import { mdToHtml } from './IssueEditor'
import { PropertyPanel, KeyLine } from './panels'
import { Activity } from './IssueDetailPage'
import { useCtxForProject } from './hooks'

export type IssueTab = 'issues' | 'cycles' | 'modules' | 'views'

/** İşler · Cycle'lar · Modüller · Görünümler sekmeleri (tüm /isler sayfalarında aynı). */
export function IssueTabs({ active }: { active: IssueTab }) {
  const nav = useNavigate()
  const to = useScopedTo()
  const go: Record<IssueTab, string> = { issues: '/isler', cycles: '/isler/cycle', modules: '/isler/moduller', views: '/isler?t=gorunumler' }
  return (
    <Tabs
      aria-label="İşler bölümleri"
      idPrefix="isler"
      value={active}
      onChange={(id) => nav(to(go[id as IssueTab]))}
      items={[
        { id: 'issues', label: 'İşler' },
        { id: 'cycles', label: "Cycle'lar" },
        { id: 'modules', label: 'Modüller' },
        { id: 'views', label: 'Görünümler' },
      ]}
    />
  )
}

/** Sağ çekmecede önizleme. */
export function PeekDrawer({ id, onClose, customer }: { id: string | null; onClose: () => void; customer: boolean }) {
  const { data: issue } = useIssue(id ?? undefined)
  const ctx = useCtxForProject(issue?.projectId ?? '')
  if (!issue) return null
  return (
    <Drawer
      open
      onClose={onClose}
      title={issue.key}
      width={520}
      actions={
        <Link className={buttonClass({ size: 'sm' })} to={`/isler/${issue.id}`} onClick={onClose}>
          <Maximize2 size={14} strokeWidth={1.75} aria-hidden="true" /> Tam sayfa
        </Link>
      }
    >
      <div className="is-peek">
        <KeyLine issue={issue} ctx={ctx} />
        <h2 className="is-h3">{issue.title}</h2>
        <PropertyPanel issue={issue} ctx={ctx} customer={customer} />
        <h3 className="is-h3">Açıklama</h3>
        {issue.description ? <div className="is-md" dangerouslySetInnerHTML={{ __html: mdToHtml(issue.description) }} /> : <p className="subtle">Açıklama yok.</p>}
        {!customer && (
          <>
            <h3 className="is-h3">Etkinlik</h3>
            <Activity issue={issue} ctx={ctx} />
          </>
        )}
      </div>
    </Drawer>
  )
}

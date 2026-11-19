import { Link, useNavigate } from 'react-router-dom'
import { Maximize2 } from 'lucide-react'
import { Drawer, Tabs } from '../../ui'
import { useScopedTo } from '../../mocks/scope'
import { useActions, useIssue } from '../../data'
import { mdToHtml } from './IssueEditor'
import { PropertyPanel, KeyLine } from './panels'
import { Activity } from './IssueDetailPage'
import { useCtxForProject } from './hooks'
import { useState } from 'react'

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
  const { updateIssue: update } = useActions()
  const ctx = useCtxForProject(issue?.projectId ?? '')
  const [draft, setDraft] = useState<{ id: string; t: string } | null>(null)
  if (!issue) return null
  const title = draft?.id === issue.id ? draft.t : issue.title
  return (
    <Drawer
      open
      onClose={onClose}
      title={issue.key}
      width={520}
      actions={
        <Link className="btn sm" to={`/isler/${issue.id}`} onClick={onClose}>
          <Maximize2 size={14} strokeWidth={1.75} aria-hidden="true" /> Tam sayfa
        </Link>
      }
    >
      <div className="is-peek">
        <KeyLine issue={issue} ctx={ctx} />
        <input
          className="is-titleinput"
          aria-label="Başlık"
          value={title}
          readOnly={customer}
          onChange={(e) => setDraft({ id: issue.id, t: e.target.value })}
          onBlur={() => {
            if (draft && draft.t.trim()) update(issue.id, { title: draft.t.trim() })
            setDraft(null)
          }}
        />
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

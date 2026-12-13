import { ArchiveBanner } from '../dashboard/archiveGuard'
import { useArchivedGuard } from '../dashboard/archiveGuardState'
import { Link, Navigate, useParams } from 'react-router-dom'
import { useStore } from '../../mocks/store'
import { useScopedTo } from '../../mocks/scope'
import { fullDate } from '../../mocks/format'
import { pushFlag } from '../../ui/flags'
import { PenpotLinks } from '../penpot/PenpotLinks'
import { Card, DetailLayout, EmptyState, Input, Lozenge, ProjectBadge, RelativeTime, Toggle } from '../../ui'
import { DocEditor } from './DocEditor'
import { docKind, useVisibleDocs } from './mocks'
import './specs.css'

export function DocDetailPage() {
  const { id = '' } = useParams()
  const to = useScopedTo()
  const docs = useVisibleDocs()
  const customerView = useStore((s) => s.customerView)
  const questions = useStore((s) => s.questions)
  const editDoc = useStore((s) => s.updateDoc)
  const doc = docs.find((d) => d.id === id)
  const toK = (k: string) => {
    const u = to('/belgeler')
    return `${u}${u.includes('?') ? '&' : '?'}k=${k}`
  }
  const projectId = doc?.projectId ?? ''
  const { project, archived, bannerId } = useArchivedGuard(projectId)

  if (!doc) {
    return <EmptyState title="Belge bulunamadı" description={customerView ? 'Bu belge müşteri görünümünde gösterilmez.' : 'Adres yanlış olabilir.'} action={<Link to={to('/belgeler')}>Belge listesi</Link>} />
  }
  if (doc.isFolder) return <Navigate to={toK(doc.id)} replace />

  const parent = docs.find((d) => d.id === doc.parentId)
  const pin = questions.find((q) => q.projectId === projectId && q.status === 'open')?.key ?? 'S-?'
  const customer = doc.visibility === 'customer'

  const side = customerView ? undefined : (
    <div className="sp-side">
      <Card>
        <h3>Belge</h3>
        {project && <div className="sp-kv"><span>Proje</span><ProjectBadge short={project.short} color={project.color} name={project.title} /></div>}
        <div className="sp-kv"><span>Tür</span><span>{docKind(doc)}</span></div>
        <div className="sp-kv"><span>Durum</span><Lozenge tone={doc.status === 'published' ? 'done' : 'def'}>{doc.status === 'published' ? 'Yayında' : 'Taslak'}</Lozenge></div>
        <div className="sp-kv"><span>Oluşturma</span><span>{fullDate(doc.createdAt)}</span></div>
        <div className="sp-kv"><span>Güncelleme</span><span><RelativeTime value={doc.updatedAt} /></span></div>
      </Card>
      <Card>
        <h3>Görünürlük</h3>
        <Toggle
          label="Müşteriye açık"
          checked={customer}
          disabled={archived}
          onChange={(on) => {
            editDoc(doc.id, { visibility: on ? 'customer' : 'internal' })
            pushFlag({ channel: 'bildirim', title: on ? 'Belge müşteriye açıldı' : 'Belge yalnız iç görünümde', description: doc.title })
          }}
        />
        <p className="sp-note">Kapalıyken müşteri görünümünde bu belge listede çıkmaz.</p>
      </Card>
    </div>
  )

  return (
    <DetailLayout
      header={{
        crumbs: [
          { label: 'Belgeler', to: parent ? toK(parent.id) : to('/belgeler') },
          { label: doc.title },
        ],
        title: customerView ? doc.title : 'Belge',
        meta: <Lozenge tone={customer ? 'prog' : 'def'}>{customer ? 'Müşteri' : 'İç'}</Lozenge>,
      }}
      actions={side}
    >
      <ArchiveBanner projectId={projectId} />
      {!customerView && (
        <div className="u-margin-bottom-16">
          <Input key={doc.id} label="Başlık" defaultValue={doc.title} disabled={archived} aria-describedby={bannerId} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== doc.title) editDoc(doc.id, { title: v }) }} />
        </div>
      )}
      <DocEditor key={`${doc.id}-${customerView}`} initialMd={doc.body} readOnly={customerView || archived} pinKey={pin} onSave={(md) => editDoc(doc.id, { body: md })} />
      <PenpotLinks recordType="document" recordId={doc.id} hidden={customerView} readOnly={archived} />
    </DetailLayout>
  )
}

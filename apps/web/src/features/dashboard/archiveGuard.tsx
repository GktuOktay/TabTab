import { useState } from 'react'
import { Archive } from 'lucide-react'
import { Button, pushFlag } from '../../ui'
import { useActions, useCustomerView, useProject, isArchivedProject } from '../../data'
import type { Project } from '../../repo'
import { t, tf } from './copy'

/** Afişin kimliği: kapalı denetimler `aria-describedby` ile buna bağlanır (tasarım notu §7). */
export const ARCHIVE_BANNER_ID = 'archive-banner'
/** "Arşivden çıkar" düğmesinin kimliği: arşivlemeden sonra odak buraya taşınır. */
export const ARCHIVE_UNARCHIVE_ID = 'archive-unarchive'

export interface ArchivedGuard {
  /** Projesi arşivli: ekleme/düzenleme/imza/cevap denetimleri çizilmez ya da `disabled` olur. */
  archived: boolean
  project: Project | undefined
  /** Arşivliyse afiş kimliği (disabled denetimlerin `aria-describedby`'ı), değilse undefined. */
  bannerId: string | undefined
}

/** Kayıt sayfaları tek bu kancayı çağırır (spec-0018 AC-9); afişi `ArchiveBanner` çizer. */
export function useArchivedGuard(projectId: string | undefined): ArchivedGuard {
  const project = useProject(projectId || undefined)
  const archived = isArchivedProject(project)
  return { archived, project, bannerId: archived ? ARCHIVE_BANNER_ID : undefined }
}

/** Arşivli proje afişi (`role="status"`); "Arşivden çıkar" yalnız CEO'da. Müşteri görünümünde arşivli proje zaten 404 (afiş yok). */
export function ArchiveBanner({ projectId }: { projectId: string | undefined }) {
  const { archived, project } = useArchivedGuard(projectId)
  const customerView = useCustomerView()
  const { unarchiveProject } = useActions()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  if (!archived || !project || customerView) return null
  const unarchive = async () => {
    setBusy(true)
    setFailed(false)
    const r = await unarchiveProject(project.id)
    setBusy(false)
    if (r.ok) pushFlag({ channel: 'basari', title: tf('archive.undone', { code: project.key }) })
    else setFailed(true)
  }
  return (
    <>
      <div className="cv-banner arc-banner" role="status" id={ARCHIVE_BANNER_ID}>
        <span className="arc-msg">
          <Archive size={16} aria-hidden="true" />
          <span>{t('archive.banner')}</span>
        </span>
        <span className="arc-grow" />
        <Button id={ARCHIVE_UNARCHIVE_ID} size="sm" variant="secondary" loading={busy} onClick={() => void unarchive()}>
          {t('archive.action.unarchive')}
        </Button>
      </div>
      {failed && (
        <div className="arc-err" role="alert">
          {t('archive.error.failed')}
        </div>
      )}
    </>
  )
}

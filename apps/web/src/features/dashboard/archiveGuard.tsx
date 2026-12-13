import { useState } from 'react'
import { Archive } from 'lucide-react'
import { Button, pushFlag } from '../../ui'
import { useActions, useCustomerView } from '../../data'
import { t, tf } from './copy'
import { ARCHIVE_BANNER_ID, ARCHIVE_UNARCHIVE_ID, useArchivedGuard } from './archiveGuardState'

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

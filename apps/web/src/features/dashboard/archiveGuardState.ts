import { useProject, isArchivedProject } from '../../data'
import type { Project } from '../../repo'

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

import { Modal } from '../../ui'
import { ExportPanel } from './ExportPanel'
import type { TransferApi } from './transferApi'

/** Proje sayfasındaki "Projeyi dışa aktar": yalnız bu projeyi seçili açar (spec-0008). */
export function ExportProjectDialog({ open, onClose, project, api }: { open: boolean; onClose: () => void; project: { id: string; code: string; title: string }; api?: TransferApi }) {
  return (
    <Modal open={open} onClose={onClose} title={`${project.code} projesini dışa aktar`} size="md" closeButton>
      <ExportPanel projects={[project]} preselect={[project.id]} {...(api ? { api } : {})} />
    </Modal>
  )
}

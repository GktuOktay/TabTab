import { useNavigate } from 'react-router-dom'
import { ProjectFormModal } from '../features/dashboard/ProjectFormModal'
import { useOverlays } from './overlays'

/** Genel "Yeni proje" / "Proje bilgilerini düzenle" penceresi (topbar, ⌘K, Projeler ve proje sayfası açar). */
export function ProjectFormHost() {
  const navigate = useNavigate()
  const { projectForm, closeProjectForm } = useOverlays()
  return <ProjectFormModal open={projectForm.open} projectId={projectForm.id} onClose={closeProjectForm} onCreated={(p) => navigate(`/projeler/${p.id}`)} />
}

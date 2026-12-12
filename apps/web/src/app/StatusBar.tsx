import { Link } from 'react-router-dom'
import { Map, RefreshCw } from 'lucide-react'
import { useActiveProject, usePhaseBrief } from '../data'
import { useOverlays } from './overlays'

const VERSION = 'v1.0.0'
const SYNC_TIME = new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date())

/** Durum çubuğu: bağlantı, faz, eşitleme, sürüm. */
export function StatusBar() {
  const project = useActiveProject()
  const phase = usePhaseBrief(project?.id, project?.activePhaseId)
  const setPalette = useOverlays((s) => s.setPalette)

  return (
    <footer className="statusbar" aria-label="Durum çubuğu">
      <span className="sb" role="status" title="Yerel sunucu bağlı (mock veri)">
        <span className="pulse" aria-hidden="true" />
        Bağlı
      </span>
      {phase && project && (
        <Link className="sb opt u-text-decoration-none" to={`/plan?p=${project.id}`} title="Aktif faz">
          <Map className="i" size={14} strokeWidth={1.75} aria-hidden="true" />
          {phase.key} {phase.title} · %{phase.progress}
        </Link>
      )}
      <span className="sb-sp" />
      <span className="sb opt" title="Son eşitleme (mock)">
        <RefreshCw className="i" size={14} strokeWidth={1.75} aria-hidden="true" />
        Eşitlendi {SYNC_TIME}
      </span>
      <button type="button" className="sb opt" onClick={() => setPalette(true)} aria-label="Komut paletini aç ⌘K">
        <kbd>⌘K</kbd>
      </button>
      <span className="sb opt subtlest">{VERSION}</span>
    </footer>
  )
}

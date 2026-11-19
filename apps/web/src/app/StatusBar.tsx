import { Link } from 'react-router-dom'
import { Bot, Map, RefreshCw } from 'lucide-react'
import { Popover, cx } from '../ui'
import { useActiveProject, useAgentList, usePlanRecords } from '../data'
import { useOverlays } from './overlays'

const VERSION = 'v0.1.0'
const SYNC_TIME = new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date())

/** Durum çubuğu: bağlantı, çalışan ajanlar, faz, eşitleme, sürüm. */
export function StatusBar() {
  const agents = useAgentList()
  const project = useActiveProject()
  const phases = usePlanRecords('phases')
  const phase = phases.find((p) => p.id === project?.activePhaseId)
  const setPalette = useOverlays((s) => s.setPalette)

  const busy = agents.filter((a) => a.status === 'working' || a.status === 'stuck')
  const stuck = agents.filter((a) => a.status === 'stuck').length
  const label = stuck > 0 ? `${stuck} ajan takıldı` : `${busy.length} ajan çalışıyor`

  return (
    <footer className="statusbar" aria-label="Durum çubuğu">
      <span className="sb" role="status" title="Yerel sunucu bağlı (mock veri)">
        <span className="pulse" aria-hidden="true" />
        Bağlı
      </span>
      <Popover
        placement="up"
        label="Şu an çalışan ajanlar"
        className="u-width-320"
        panelClassName="menu"
        trigger={(p) => (
          <button type="button" className={cx('sb', stuck > 0 && 'warn')} {...p}>
            <Bot className="i" size={14} strokeWidth={1.75} aria-hidden="true" />
            {label}
          </button>
        )}
      >
        {({ close }) => (
          <>
            <div className="mh">Şu an çalışanlar</div>
            {busy.length === 0 && <div className="subtle small u-padding-4-12-8">Şu an çalışan ajan yok.</div>}
            {busy.map((a) => (
              <div key={a.id} className="mi u-cursor-default">
                {a.status === 'working' ? <span className="spin u-color-var-brand" aria-hidden="true" /> : <span className="dot u-background-var-warning-bold" aria-hidden="true" />}
                <span className="grow">
                  {a.role} · {a.currentLabel}
                  {a.status === 'stuck' && <span className="sr-only"> (takıldı)</span>}
                </span>
                <span className="subtlest small">{a.minutes} dk</span>
              </div>
            ))}
            <div className="sep" />
            <Link className="mi u-text-decoration-none" to="/ajanlar" onClick={close}>
              <Bot className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
              Ajanlar sayfasını aç
            </Link>
          </>
        )}
      </Popover>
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

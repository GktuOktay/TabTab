import { Link } from 'react-router-dom'
import { Bot, Map, RefreshCw, Activity } from 'lucide-react'
import { Menu, Popover, cx } from '../ui'
import { useStore } from '../mocks/store'
import { MOTION_LABEL, usePreferences, type Motion } from './preferences'
import { useOverlays } from './overlays'

const VERSION = 'v0.1.0'
const SYNC_TIME = new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date())

/** Durum çubuğu: bağlantı, çalışan ajanlar, faz, eşitleme, hareket seviyesi, sürüm. */
export function StatusBar() {
  const agents = useStore((s) => s.agents)
  const activeId = useStore((s) => s.activeProjectId)
  const project = useStore((s) => s.projects.find((p) => p.id === activeId))
  const phase = useStore((s) => s.phases.find((p) => p.id === project?.activePhaseId))
  const motion = usePreferences((s) => s.motion)
  const setMotion = usePreferences((s) => s.setMotion)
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
        style={{ width: 320 }}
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
            {busy.length === 0 && <div className="subtle small" style={{ padding: '4px 12px 8px' }}>Şu an çalışan ajan yok.</div>}
            {busy.map((a) => (
              <div key={a.id} className="mi" style={{ cursor: 'default' }}>
                {a.status === 'working' ? <span className="spin" style={{ color: 'var(--brand)' }} aria-hidden="true" /> : <span className="dot" style={{ background: 'var(--warning-bold)' }} aria-hidden="true" />}
                <span className="grow">
                  {a.role} · {a.currentLabel}
                  {a.status === 'stuck' && <span className="sr-only"> (takıldı)</span>}
                </span>
                <span className="subtlest small">{a.minutes} dk</span>
              </div>
            ))}
            <div className="sep" />
            <Link className="mi" to="/ajanlar" onClick={close} style={{ textDecoration: 'none' }}>
              <Bot className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
              Ajanlar sayfasını aç
            </Link>
          </>
        )}
      </Popover>
      {phase && project && (
        <Link className="sb opt" to={`/plan?p=${project.id}`} style={{ textDecoration: 'none' }} title="Aktif faz">
          <Map className="i" size={14} strokeWidth={1.75} aria-hidden="true" />
          {phase.key} {phase.title} · %{phase.progress}
        </Link>
      )}
      <span className="sb-sp" />
      <span className="sb opt" title="Son eşitleme (mock)">
        <RefreshCw className="i" size={14} strokeWidth={1.75} aria-hidden="true" />
        Eşitlendi {SYNC_TIME}
      </span>
      <Menu
        placement="up"
        align="right"
        label="Hareket seviyesi"
        width={180}
        items={(['full', 'reduced', 'off'] as Motion[]).map((m) => ({ id: m, label: MOTION_LABEL[m], checked: m === motion, onSelect: () => setMotion(m) }))}
        trigger={(p) => (
          <button type="button" className="sb" {...p}>
            <Activity className="i" size={14} strokeWidth={1.75} aria-hidden="true" />
            Hareket: {MOTION_LABEL[motion]}
          </button>
        )}
      />
      <button type="button" className="sb opt" onClick={() => setPalette(true)} aria-label="Komut paletini aç">
        <kbd>⌘K</kbd>
      </button>
      <span className="sb opt subtlest">{VERSION}</span>
    </footer>
  )
}

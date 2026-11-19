import { useEffect } from 'react'
import { CHANNEL_LABEL, NOTIFY_CHANNELS, type ChannelDelivery, type NotifyChannelId, type NotifyPrefsValue } from '@tabtab/domain'
import { Toggle } from '../../ui'
import { useAllProjects } from '../../data'
import { prefsOrDefault, useServerNotifyPrefs } from '../../app/notifyPrefs'
import { ExternalNotifyPrefs } from './ExternalNotifyPrefs'
import './dashboard.css'

const WAYS: Array<[keyof ChannelDelivery, string]> = [
  ['badge', 'Uygulama içi rozet'],
  ['push', 'Canlı itme (SSE)'],
  ['browser', 'Tarayıcı bildirimi'],
]
const ZONES = ['Europe/Istanbul', 'UTC', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'Asia/Dubai']

/**
 * WP-13 (F-119): sunucuda saklanan bildirim tercihleri. Kanal başına rozet / SSE / tarayıcı, sessiz saatler (tarayıcı
 * bildirimini kapatır, rozet kalır), acil onay istisnası ve proje susturma. Her değişiklik hemen sunucuya yazılır.
 */
export function ServerNotifyPrefs() {
  const { prefs, error, load, save } = useServerNotifyPrefs()
  const projects = useAllProjects().data
  useEffect(() => {
    if (!prefs) void load()
  }, [prefs, load])
  const p = prefsOrDefault(prefs)
  const put = (patch: Partial<NotifyPrefsValue>) => void save({ ...p, ...patch })
  const setWay = (c: NotifyChannelId, way: keyof ChannelDelivery, v: boolean) => put({ channels: { ...p.channels, [c]: { ...p.channels[c], [way]: v } } })
  const setQuiet = (patch: Partial<NotifyPrefsValue['quiet']>) => put({ quiet: { ...p.quiet, ...patch } })
  const toggleMute = (id: string, on: boolean) => put({ mutedProjects: on ? [...new Set([...p.mutedProjects, id])] : p.mutedProjects.filter((x) => x !== id) })
  const zones = ZONES.includes(p.quiet.timezone) ? ZONES : [p.quiet.timezone, ...ZONES]

  return (
    <section aria-label="Sunucu bildirim tercihleri" data-testid="server-notify-prefs">
      <b>Bildirim kanalları</b>
      <div className="u-overflow-auto">
        <table className="dash-mtx">
          <caption className="subtle u-text-align-left_padding-bottom-8">Kanal başına teslim yolları (sunucuda saklanır)</caption>
          <thead>
            <tr>
              <th scope="col">Kanal</th>
              {WAYS.map(([, label]) => (
                <th key={label} scope="col">{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {NOTIFY_CHANNELS.map((c) => (
              <tr key={c}>
                <td>{CHANNEL_LABEL[c]}</td>
                {WAYS.map(([way, label]) => (
                  <td key={way}>
                    <label className="check u-justify-content-center">
                      <input type="checkbox" aria-label={`${CHANNEL_LABEL[c]}: ${label}`} checked={p.channels[c][way]} onChange={(e) => setWay(c, way, e.target.checked)} />
                    </label>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="dash-grid dash-3 u-margin-top-16">
        <div>
          <b>Sessiz saatler</b>
          <div className="u-display-flex_gap-8_align-items-center_margin-8-0_flex-wrap-wrap">
            <Toggle label="Sessiz saatler" checked={p.quiet.enabled} onChange={(v) => setQuiet({ enabled: v })} />
            <input type="time" aria-label="Sessiz saat başlangıcı" value={p.quiet.start} disabled={!p.quiet.enabled} onChange={(e) => e.target.value && setQuiet({ start: e.target.value })} />
            <span aria-hidden="true">–</span>
            <input type="time" aria-label="Sessiz saat bitişi" value={p.quiet.end} disabled={!p.quiet.enabled} onChange={(e) => e.target.value && setQuiet({ end: e.target.value })} />
          </div>
          <label className="u-display-flex_gap-8_align-items-center_margin-8-0_flex-wrap-wrap">
            <span>Saat dilimi</span>
            <select aria-label="Saat dilimi" value={p.quiet.timezone} disabled={!p.quiet.enabled} onChange={(e) => setQuiet({ timezone: e.target.value })}>
              {zones.map((z) => (
                <option key={z} value={z}>{z}</option>
              ))}
            </select>
          </label>
          <span className="subtle m">Sessiz saatte tarayıcı bildirimi susar; rozet ve liste kalır.</span>
          <div className="u-margin-8-0">
            <Toggle label="Acil onaylar sessiz saati ve susturmayı aşsın" checked={p.urgentBypass} onChange={(v) => put({ urgentBypass: v })} />
          </div>
        </div>
        <div>
          <b>Proje sustur</b>
          <div className="u-display-grid_gap-4_margin-8-0">
            {projects.length === 0 && <span className="subtle m">Proje yok.</span>}
            {projects.map((pr) => (
              <label key={pr.id} className="check">
                <input type="checkbox" aria-label={`${pr.title} projesini sustur`} checked={p.mutedProjects.includes(pr.id)} onChange={(e) => toggleMute(pr.id, e.target.checked)} />
                <span>{pr.title}</span>
              </label>
            ))}
          </div>
          <span className="subtle m">Susturulan projeden rozet, canlı itme ve tarayıcı bildirimi gelmez; liste kaydı kalır.</span>
        </div>
      </div>
      <ExternalNotifyPrefs prefs={p} onChange={put} />
      {error && <p role="alert" className="subtle m">Tercihler kaydedilemedi: {error}</p>}
    </section>
  )
}

import { Checkbox, Segmented, Select, Toggle, useFlags } from '../../ui'
import { useStore } from '../../mocks/store'
import { NOTIF_EVENTS } from '../../mocks/prefs'
import type { NotifLevel, NotifPrefs, NotifRow } from '../../mocks/types'
import './dashboard.css'

/** Bildirim ayar matrisi (bilesenler.html §02). Değerler store'da (prefs) durur ve tarayıcıda saklanır (mock). */
export function NotificationPrefs() {
  const p = useStore((s) => s.prefs)
  const setPrefs = useStore((s) => s.setNotifPrefs)
  const { lifeSeconds, setLife } = useFlags()
  const save = (patch: Partial<NotifPrefs>) => setPrefs(patch)
  const setCell = (ev: string, i: 0 | 1 | 2, v: boolean) => save({ matrix: { ...p.matrix, [ev]: p.matrix[ev].map((x, j) => (j === i ? v : x)) as NotifRow } })
  const setLevel = (ev: string, v: NotifLevel) => save({ matrix: { ...p.matrix, [ev]: [p.matrix[ev][0], p.matrix[ev][1], p.matrix[ev][2], v] } })
  return (
    <div>
      <div style={{ overflow: 'auto' }}>
        <table className="dash-mtx">
          <caption className="subtle" style={{ textAlign: 'left', paddingBottom: 8 }}>Olay başına kanal ve önem</caption>
          <thead><tr><th scope="col">Olay</th><th scope="col">Kanal</th><th scope="col">Uygulama içi</th><th scope="col">Masaüstü</th><th scope="col">Ses</th><th scope="col">Önem</th></tr></thead>
          <tbody>
            {NOTIF_EVENTS.map(([name, ch]) => (
              <tr key={name}>
                <td>{name}</td><td>{ch}</td>
                {([0, 1, 2] as const).map((i) => <td key={i}><label className="check" style={{ justifyContent: 'center' }}><input type="checkbox" aria-label={`${name}: ${['uygulama içi', 'masaüstü', 'ses'][i]}`} checked={p.matrix[name][i] as boolean} onChange={(e) => setCell(name, i, e.target.checked)} /></label></td>)}
                <td><Select aria-label={`${name}: önem`} value={p.matrix[name][3] as string} onChange={(e) => setLevel(name, e.target.value as NotifLevel)} options={['Acil', 'Normal', 'Sessiz'].map((v) => ({ value: v, label: v }))} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="dash-grid dash-3" style={{ marginTop: 16 }}>
        <div>
          <b>Sessiz saatler</b>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0', flexWrap: 'wrap' }}>
            <Toggle label="Sessiz saatler" checked={p.quiet} onChange={(v) => save({ quiet: v })} />
            <input type="time" aria-label="Sessiz saat başlangıcı" value={p.from} disabled={!p.quiet} onChange={(e) => save({ from: e.target.value })} />
            <span aria-hidden="true">–</span>
            <input type="time" aria-label="Sessiz saat bitişi" value={p.to} disabled={!p.quiet} onChange={(e) => save({ to: e.target.value })} />
          </div>
          <span className="subtle m">Acil olanlar sessiz saatte de gelir.</span>
        </div>
        <div>
          <b>Flag süresi</b>
          <div style={{ margin: '8px 0' }}>
            <Segmented<string> aria-label="Flag süresi" value={String(lifeSeconds)} onChange={(v) => setLife(Number(v))} options={[{ value: '5', label: '5 sn' }, { value: '8', label: '8 sn' }, { value: '15', label: '15 sn' }]} />
          </div>
          <span className="subtle m">Acil flag'ler siz kapatana kadar kalır.</span>
        </div>
        <div>
          <b>Gruplama</b>
          <div style={{ display: 'grid', gap: 4, margin: '8px 0' }}>
            <Checkbox label="Aynı işten gelenleri birleştir" checked={p.group} onChange={(e) => save({ group: e.target.checked })} />
            <Checkbox label="Ajan etkinliğini günlük özette topla" checked={p.digest} onChange={(e) => save({ digest: e.target.checked })} />
          </div>
        </div>
      </div>
    </div>
  )
}

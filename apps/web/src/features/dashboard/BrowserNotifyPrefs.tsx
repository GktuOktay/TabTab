import { useState } from 'react'
import { Checkbox, Toggle } from '../../ui'
import { usePreferences } from '../../app/preferences'
import { permissionState, type PermissionState } from '../../app/browserNotify'

const STATE_TEXT: Record<PermissionState, string> = {
  granted: 'İzin verildi',
  denied: 'Engellendi',
  default: 'İzin henüz verilmedi',
  unsupported: 'Bu tarayıcıda desteklenmiyor',
}

/** Ayarlar > Bildirimler: tarayıcı bildirimi anahtarı. İzin yalnız anahtara tıklanınca istenir. */
export function BrowserNotifyPrefs() {
  const { browserNotify: p, setBrowserNotify } = usePreferences()
  const [perm, setPerm] = useState<PermissionState>(permissionState)
  const on = p.enabled && perm === 'granted'

  const toggle = async (v: boolean) => {
    if (!v) return setBrowserNotify({ enabled: false })
    let state = permissionState()
    if (state === 'default') {
      try {
        state = await Notification.requestPermission()
      } catch {
        state = permissionState()
      }
    }
    setPerm(state)
    setBrowserNotify({ enabled: state === 'granted' })
  }

  return (
    <div>
      <b>Tarayıcı bildirimleri</b>
      <div className="u-margin-8-0">
        <Toggle label="Tarayıcı bildirimleri" checked={on} disabled={perm === 'unsupported' || perm === 'denied'} onChange={(v) => void toggle(v)} />
      </div>
      <span className="subtle m" role="status">
        {STATE_TEXT[perm]}
        {perm === 'denied' && '. Açmak için adres çubuğundaki site ayarlarından bildirimlere izin verin, sonra sayfayı yenileyin.'}
      </span>
      <div className="u-display-grid_gap-4_margin-8-0">
        <Checkbox label="Sorular" checked={p.questions} disabled={!on} onChange={(e) => setBrowserNotify({ questions: e.target.checked })} />
        <Checkbox label="İmzalar ve onaylar" checked={p.approvals} disabled={!on} onChange={(e) => setBrowserNotify({ approvals: e.target.checked })} />
      </div>
      <span className="subtle m">Yalnız sekme arka plandayken gelir.</span>
    </div>
  )
}

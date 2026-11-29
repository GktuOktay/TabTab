import { useCallback, useEffect, useState } from 'react'
import { CHANNEL_LABEL, NOTIFY_CHANNELS, type ExternalDelivery, type NotifyChannelId, type NotifyPrefsValue } from '@tabtab/domain'
import { Button, Checkbox } from '../../ui'
import { repo } from '../../repo'
import type { ExternalNotifyStatusView } from '../../repo/types'

const STATE_LABEL = { pending: 'bekliyor', sent: 'gönderildi', failed: 'başarısız' } as const
const TARGET_LABEL = { email: 'E-posta', ntfy: 'ntfy' } as const

interface Props {
  prefs: NotifyPrefsValue
  onChange: (patch: Partial<NotifyPrefsValue>) => void
}

/**
 * Dış bildirim (e-posta özeti, ntfy). Sunucuda yapılandırılmamışsa anahtarlar HİÇ görünmez; yalnız bir ipucu çıkar.
 * İçerik asgari: başlık + bağlantı. Sessiz saat ve proje susturma burada da geçerlidir; e-posta en fazla 10 dakikada bir özet gönderir.
 */
export function ExternalNotifyPrefs({ prefs, onChange }: Props) {
  const [st, setSt] = useState<ExternalNotifyStatusView | null>(null)
  const [failed, setFailed] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const apply = useCallback((r: Awaited<ReturnType<typeof repo.notifications.externalStatus>>) => {
    if (r.ok) {
      setSt(r.data)
      setFailed(false)
    } else setFailed(true)
  }, [])
  useEffect(() => {
    let live = true
    void repo.notifications.externalStatus().then((r) => live && apply(r))
    return () => {
      live = false
    }
  }, [apply])

  if (st === null && !failed) return null
  const email = st?.email.configured === true
  const ntfy = st?.ntfy.configured === true
  if (!email && !ntfy) {
    return (
      <p className="subtle m u-margin-top-16" data-testid="external-notify-hint">
        E-posta ve ntfy bildirimleri yapılandırılmamış. Sunucu ortamında SMTP ya da ntfy ayarlandığında burada kanal başına anahtarlar görünür (Kurulum Kılavuzu, “Dış bildirim”).
      </p>
    )
  }

  const set = (c: NotifyChannelId, key: keyof ExternalDelivery, v: boolean) => onChange({ external: { ...prefs.external, [c]: { ...prefs.external[c], [key]: v } } })
  const test = async () => {
    setBusy(true)
    const r = await repo.notifications.externalTest()
    setBusy(false)
    if (!r.ok) setMsg(`Test gönderilemedi: ${r.reason}`)
    else setMsg(r.data.results.map((x) => `${TARGET_LABEL[x.target]}: ${x.ok ? 'gönderildi' : `başarısız (${x.error ?? 'hata'})`}`).join(' · '))
    apply(await repo.notifications.externalStatus())
  }

  return (
    <section aria-label="Dış bildirim" data-testid="external-notify" className="u-margin-top-16">
      <b>Dış bildirim (e-posta, ntfy)</b>
      <div className="u-overflow-auto">
        <table className="dash-mtx">
          <caption className="subtle u-text-align-left_padding-bottom-8">Yalnız başlık ve bağlantı gider. Sessiz saat ve susturulan proje burada da geçerlidir; e-posta en fazla 10 dakikada bir özet olarak gelir.</caption>
          <thead>
            <tr>
              <th scope="col">Kanal</th>
              {email && <th scope="col">E-posta</th>}
              {ntfy && <th scope="col">ntfy</th>}
            </tr>
          </thead>
          <tbody>
            {NOTIFY_CHANNELS.map((c) => (
              <tr key={c}>
                <td>{CHANNEL_LABEL[c]}</td>
                {email && (
                  <td>
                    <Checkbox className="u-justify-content-center" label={<span className="sr-only">{`${CHANNEL_LABEL[c]}: e-posta`}</span>} aria-label={`${CHANNEL_LABEL[c]}: e-posta`} checked={prefs.external[c].email} onChange={(e) => set(c, 'email', e.target.checked)} />
                  </td>
                )}
                {ntfy && (
                  <td>
                    <Checkbox className="u-justify-content-center" label={<span className="sr-only">{`${CHANNEL_LABEL[c]}: ntfy`}</span>} aria-label={`${CHANNEL_LABEL[c]}: ntfy`} checked={prefs.external[c].ntfy} onChange={(e) => set(c, 'ntfy', e.target.checked)} />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="u-display-flex_gap-8_align-items-center_margin-8-0_flex-wrap-wrap">
        <Button size="sm" disabled={busy} onClick={() => void test()}>Test gönder</Button>
        {email && <span className="subtle m">Alıcı: {st?.email.to.join(', ')}</span>}
        {msg && <span role="status" className="subtle m">{msg}</span>}
      </div>
      {st && st.deliveries.length > 0 && (
        <ul className="subtle m" aria-label="Son dış teslimler">
          {st.deliveries.slice(0, 5).map((d) => (
            <li key={d.id}>
              {TARGET_LABEL[d.target]} · {d.kind === 'test' ? 'test' : d.title} · {STATE_LABEL[d.state]}
              {d.state !== 'sent' && d.attempts > 0 ? ` (deneme ${d.attempts})` : ''}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

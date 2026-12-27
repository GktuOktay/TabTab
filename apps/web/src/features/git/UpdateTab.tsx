import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { DATA_SOURCE } from '../../repo'
import { Card, EmptyState, Lozenge, type LozengeTone, LoadingState } from '../../ui'
import { gitApi, type GitApi, type UpdateStatusT } from './gitApi'
import '../dashboard/dashboard.css'

const TONE: Record<UpdateStatusT['runs'][number]['status'], LozengeTone> = { succeeded: 'done', refused: 'warn', rolled_back: 'warn', failed: 'err' }
const LABEL: Record<UpdateStatusT['runs'][number]['status'], string> = { succeeded: 'Kuruldu', refused: 'Reddedildi (imza)', rolled_back: 'Geri alındı', failed: 'Başarısız' }

/** Ayarlar > Güncelleme (spec-0004 §7): kurulu sürüm, bakım kipi, sabit doğrulama politikası ve son güncelleme çalışmaları. */
export function UpdateTab({ api }: { api?: GitApi }) {
  const a = api ?? (DATA_SOURCE === 'http' ? gitApi() : null)
  const [st, setSt] = useState<UpdateStatusT | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!a) return
    let live = true
    void a.updateStatus().then((r) => {
      if (!live) return
      if (r.ok) setSt(r.data)
      else setError(r.reason)
    })
    return () => {
      live = false
    }
  }, [a])

  if (!a) return <EmptyState title="Güncelleme durumu yalnız sunucu modunda" description="Bu sekme gerçek sunucuya bağlıyken çalışır." />
  if (error) return <div className="dash-warn" role="alert">{error}</div>
  if (!st) return <LoadingState />

  return (
    <div className="dash-grid">
      <Card aria-labelledby="up-cur">
        <h2 id="up-cur" className="dash-card-h u-font-size-14">
          Kurulu sürüm {st.maintenance && <Lozenge tone="warn">Bakım kipi: yazma durdu</Lozenge>}
        </h2>
        <p className="u-margin-0"><b>{st.current.version}</b> · <code>{st.current.commit}</code></p>
        <p className="subtle small">Veritabanı şeması: <code>{st.current.migration ?? '-'}</code></p>
        <p className="subtle small">
          Kök klasörde <code>docker compose</code> ile kurduysanız: önce yedek alın ve çalışan imajı saklayın (adımlar: <Link to="/yardim/kurulum#guncelleme">Kurulum &gt; Güncelleme</Link>), sonra TabTab klasöründe <code>git pull</code> ve <code>docker compose up -d --build --remove-orphans</code> çalıştırın. Bu yolda imza doğrulaması yoktur: indirdiğiniz kod olduğu gibi derlenir.
        </p>
        <p className="subtle small">
          <code>./stack</code> ile kurduysanız: <code>./stack tabtab update --image …@sha256:… --version x.y.z</code>. Bu komut host'ta, sizin kullanıcınızla yürür; imzayı doğrulamadan hiçbir şey kurmaz.
        </p>
      </Card>
      <Card aria-labelledby="up-pol">
        <h2 id="up-pol" className="dash-card-h u-font-size-14">Doğrulama politikası (sabit)</h2>
        <p className="subtle small u-margin-0">Yalnız <code>./stack</code> ile yapılan güncellemede geçerlidir: yalnız şu kimlikten imzalı imaj kurulur; ayardan, ortamdan ya da bayraktan gevşetilemez.</p>
        <ul className="dash-list" aria-label="Politika">
          <li><div className="t">Sağlayıcı<div className="m"><code>{st.policy.issuer}</code></div></div></li>
          <li><div className="t">İş akışı<div className="m"><code>{st.policy.workflow}</code></div></div></li>
          <li><div className="t">Etiket<div className="m"><code>{st.policy.tagPattern}</code></div></div></li>
        </ul>
      </Card>
      <Card aria-labelledby="up-runs">
        <h2 id="up-runs" className="dash-card-h u-font-size-14">Son güncellemeler</h2>
        <p className="subtle small">Yalnız <code>./stack tabtab update</code> çalışmaları burada görünür; kök kurulumdaki güncellemeler kaydedilmez.</p>
        {st.runs.length === 0 ? <p className="subtle">Henüz güncelleme çalıştırılmadı.</p> : (
          <ul className="dash-list" aria-label="Güncelleme çalışmaları">
            {st.runs.map((r) => (
              <li key={r.id}>
                <div className="t">
                  {r.fromVersion} → {r.toVersion}
                  <div className="m">{r.finishedAt}{r.reason ? ` · ${r.reason}` : ''} · {r.steps.map((s) => `${s.name}${s.ok ? '' : ' ✗'}`).join(' › ')}</div>
                </div>
                <Lozenge tone={TONE[r.status]}>{LABEL[r.status]}</Lozenge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}

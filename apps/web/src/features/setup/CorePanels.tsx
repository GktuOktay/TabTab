import { Link } from 'react-router-dom'
import { Check, TriangleAlert } from 'lucide-react'
import { Button, Card, Lozenge, buttonClass } from '../../ui'
import { Confetti, DoneBadge } from './art'
import { STEP_ICON } from './panels.lib'
import type { SetupStatusT } from './setupApi'
import { NEXT_CARDS, STEPS } from './setupText'

/** Çekirdek kurulum bitti: küçük kutlama + "Sonraki adımlar"a ya da Pano'ya geçiş. */
export function DonePanel({ status, busy, error, onNext, onFinish }: { status: SetupStatusT; busy: boolean; error: string; onNext: () => void; onFinish: () => void }) {
  const admin = status.steps.find((s) => s.id === 'admin')
  const backup = status.steps.find((s) => s.id === 'yedek')
  const ready = status.complete
  return (
    <Card aria-labelledby="sw-h" className="sw-frame sw-done">
      <Confetti />
      <DoneBadge />
      <h2 id="sw-h" className="sw-title lg" tabIndex={-1}>Kurulum tamam!</h2>
      <p className="sw-what">TabTab kullanıma hazır. Süper admin hesabınız oluştu{backup?.status === 'done' ? ' ve yedekleme hazır' : ''}. Gerisi isteğe bağlı: istediğinizi şimdi, istediğinizi hiç yapmayın.</p>
      <ul className="sw-list" aria-label="Kurulum özeti">
        <li className="sw-row"><span className="sw-ic ok" aria-hidden="true"><Check size={14} strokeWidth={2} /></span><div className="sw-row-t"><b>Süper admin</b> {admin?.status === 'done' ? <Lozenge tone="done">Hazır</Lozenge> : <Lozenge tone="warn">Bekliyor</Lozenge>}</div></li>
        <li className="sw-row">
          <span className={`sw-ic ${backup?.status === 'done' ? 'ok' : 'warn'}`} aria-hidden="true">{backup?.status === 'done' ? <Check size={14} strokeWidth={2} /> : <TriangleAlert size={14} strokeWidth={2} />}</span>
          <div className="sw-row-t"><b>Yedekleme</b> {backup?.status === 'done' ? <Lozenge tone="done">Hazır</Lozenge> : <Lozenge tone="warn">Sonra bakılacak</Lozenge>}
            {backup?.status !== 'done' && <div className="sw-hint">Sorun değil; Sonraki adımlar ekranından ve Ayarlar'dan tamamlarsınız.</div>}
          </div>
        </li>
      </ul>
      {!ready && <p className="auth-error" role="alert">Süper admin oluşturulmadan kurulum bitirilemez.</p>}
      {error && <p className="auth-error" role="alert">{error}</p>}
      <div className="sw-actions end">
        <Button variant="subtle" loading={busy} disabled={!ready} onClick={onFinish}>Pano'ya git</Button>
        <Button variant="primary" loading={busy} disabled={!ready} onClick={onNext}>Sonraki adımlara bak</Button>
      </div>
    </Card>
  )
}

/** "Sonraki adımlar": isteğe bağlı sihirbazlar kart olarak. Hiçbiri zorunlu değildir. */
export function NextStepsPanel({ status, onFinish, busy }: { status: SetupStatusT; onFinish: () => void; busy: boolean }) {
  const cards = NEXT_CARDS.filter((c) => c.id !== 'runner' || status.runnerPresent)
  return (
    <section aria-labelledby="sw-h" className="sw-next">
      <h2 id="sw-h" className="sw-title lg" tabIndex={-1}>Sonraki adımlar</h2>
      <p className="sw-what">Hepsi isteğe bağlı. Şimdi birini seçebilir, hiçbirini seçmeden Pano'ya geçebilir, sonra Ayarlar &gt; Genel'deki "Kurulum" kartından dönebilirsiniz.</p>
      <ul className="sw-cards">
        {cards.map((c) => {
          const s = status.steps.find((x) => x.id === c.id)
          const Icon = STEP_ICON[c.id]
          return (
            <li key={c.id} className="sw-card">
              <span className="sw-card-ic" aria-hidden="true"><Icon size={22} strokeWidth={1.6} /></span>
              <h3 className="sw-card-t">{c.title}</h3>
              <p className="sw-card-d">{c.text}</p>
              <div className="sw-card-f">
                {s?.status === 'done' ? <Lozenge tone="done">Tamamlandı</Lozenge> : s?.status === 'skipped' ? <Lozenge tone="warn">Atlandı</Lozenge> : <Lozenge>Yapılmadı</Lozenge>}
                <Link className={buttonClass({ size: 'sm' })} to={c.to} aria-label={`${c.title}: ${s?.status === 'done' ? 'tekrar aç' : 'başla'}`}>{s?.status === 'done' ? 'Aç' : 'Başla'}</Link>
              </div>
            </li>
          )
        })}
      </ul>
      <div className="sw-actions end">
        <Button variant="primary" loading={busy} onClick={onFinish}>Pano'ya git</Button>
      </div>
      <p className="sw-note">{STEPS.bitti.what}</p>
    </section>
  )
}

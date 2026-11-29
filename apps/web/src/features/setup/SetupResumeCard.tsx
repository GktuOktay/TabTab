import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Card, buttonClass } from '../../ui'
import { dyn } from '../../ui/dyn'
import { DATA_SOURCE } from '../../repo'
import type { SetupApi, SetupStatusT } from './setupApi'
import { NEXT_URL, STEPS } from './setupText'
import './setup.css'

/** Ayarlar > Genel: "Kurulum %x" kartı. Bekleyen (atlanmış ya da yapılmamış) isteğe bağlı adımları sihirbazdan sürdürmek içindir; %100'de görünmez. */
export function SetupResumeCard({ api }: { api?: SetupApi }) {
  const [st, setSt] = useState<SetupStatusT | null>(null)
  useEffect(() => {
    if (!api && DATA_SOURCE !== 'http') return
    let live = true
    void (api ? Promise.resolve(api) : import('./setupApi').then((m) => m.setupApi())).then((a) =>
      a.status().then((r) => {
        if (live && r.ok) setSt(r.data)
      }),
    )
    return () => {
      live = false
    }
  }, [api])
  if (!st || st.steps.every((s) => s.status === 'done')) return null
  const open = st.steps.filter((s) => s.id !== 'bitti' && s.status !== 'done')
  // Çekirdek kurulum (süper admin) bitmemişse oradan, bittiyse "Sonraki adımlar" ekranından sürdürülür.
  const to = st.phase === 'ready' && st.complete ? NEXT_URL : '/baslangic'
  return (
    <Card aria-labelledby="s-kurulum">
      <h2 id="s-kurulum" className="dash-card-h u-font-size-14">Kurulum %{st.percent}</h2>
      <div className="dash-bar" aria-hidden="true"><i className="dv-w" ref={dyn({ '--dv-w': `${st.percent}%` })} /></div>
      {open.length > 0 ? (
        <p className="subtle">Yapılabilecek adımlar: {open.map((s) => STEPS[s.id].short).join(', ')}.</p>
      ) : (
        <p className="subtle">Tüm adımlar tamam; kurulumu bitirmek için sihirbazı açın.</p>
      )}
      <Link className={buttonClass({ variant: 'primary' })} to={to}>Kuruluma devam et</Link>
    </Card>
  )
}

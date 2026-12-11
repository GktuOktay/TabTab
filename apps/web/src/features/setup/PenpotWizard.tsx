import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Link2, Palette, PartyPopper } from 'lucide-react'
import { Button, Input } from '../../ui'
import { PenpotArt } from './art'
import { FollowUpWizard } from './FollowUp'
import type { SetupApi } from './setupApi'
import { ROUTE_PENPOT } from './setupText'

const ITEMS = [
  { key: 'nedir', label: 'Penpot nedir?', Icon: Palette },
  { key: 'adres', label: 'Adresini yazın', Icon: Link2 },
  { key: 'bitti', label: 'Bitti', Icon: PartyPopper },
]

const URL_RE = /^https?:\/\/[^\s/@]+(\/\S*)?$/i

/** Penpot sihirbazı (kendi rotası: /baslangic/penpot): adres kaydedilir, işlerden/speclerden tasarıma bağlantı verilir. */
export function PenpotWizard({ api }: { api?: SetupApi }) {
  const [url, setUrl] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const [ok, setOk] = useState(false)
  return (
    <FollowUpWizard
      {...(api ? { api } : {})}
      stepId="penpot"
      from={ROUTE_PENPOT}
      title="Penpot"
      items={ITEMS}
      render={(key, c) => {
        const saved = typeof c.step.data.penpotUrl === 'string' ? c.step.data.penpotUrl : ''
        const value = url ?? saved
        const save = async () => {
          const v = value.trim()
          if (!URL_RE.test(v)) return setErr('http:// ya da https:// ile başlayan bir adres girin.')
          setErr('')
          setOk(await c.saveData({ penpotUrl: v }))
        }
        switch (key) {
          case 'nedir':
            return {
              art: <PenpotArt />,
              body: <p className="sw-what">Penpot, tasarımlarınızı tuttuğunuz araçtır. Adresini TabTab'a söylerseniz iş, spec ve belgelerden ilgili tasarıma tek tıkla gidersiniz. Kullanmıyorsanız "Şimdilik atla" yeterli.</p>,
            }
          case 'adres':
            return {
              canNext: saved !== '' || ok,
              body: (
                <form className="sw-inline-form" onSubmit={(e) => { e.preventDefault(); void save() }} noValidate>
                  <Input label="Penpot adresi" help="Örn. https://penpot.example.com" value={value} onChange={(e) => { setUrl(e.target.value); setOk(false) }} error={err || undefined} autoComplete="off" spellCheck={false} />
                  <div><Button type="submit" variant="primary">Kaydet</Button>{(ok || saved !== '') && <span className="sw-ok" role="status"> <Check size={14} aria-hidden="true" /> Kaydedildi.</span>}</div>
                </form>
              ),
            }
          default:
            return { body: <p className="sw-what">Penpot adresi kaydedildi. Kurulum ve kullanım için <Link to="/yardim">Yardım</Link> sayfasına bakabilirsiniz.</p> }
        }
      }}
    />
  )
}

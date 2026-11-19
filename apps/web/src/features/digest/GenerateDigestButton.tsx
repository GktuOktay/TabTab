import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { CalendarCheck } from 'lucide-react'
import { Button } from '../../ui'
import { pushFlag } from '../../ui/flags'
import { invalidateData } from '../../data/live'
import { digestApi, type DigestApi } from './digestApi'

/** "Şimdi oluştur": içinde bulunulan haftanın özetini oluşturur (varsa yeniler) ve açar. Yalnız http modunda ve CEO görünümünde çizilir. */
export function GenerateDigestButton({ api }: { api?: DigestApi | undefined }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const run = () => {
    setBusy(true)
    void (api ?? digestApi())
      .generate({ refresh: true })
      .then((r) => {
        if (!r.ok) {
          pushFlag({ channel: 'hata', title: 'Haftalık özet oluşturulamadı', description: r.reason })
          return
        }
        pushFlag({ channel: 'basari', title: r.data.created ? 'Haftalık özet oluşturuldu' : 'Haftalık özet yenilendi', description: r.data.report.title })
        void invalidateData(qc)
        navigate(`/raporlar/haftalik/${r.data.report.id}`)
      })
      .finally(() => setBusy(false))
  }
  return (
    <Button size="sm" variant="primary" disabled={busy} onClick={run}>
      <CalendarCheck size={16} strokeWidth={1.75} aria-hidden="true" /> Şimdi oluştur
    </Button>
  )
}

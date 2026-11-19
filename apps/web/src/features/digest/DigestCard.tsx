import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Skeleton } from '../../ui'
import { digestApi, type DigestApi } from './digestApi'
import './digest.css'

/**
 * Pano kartı "Bu hafta": hafta başından bugüne canlı sayılar (biten iş, karar, bekleyen) ve son haftalık özete bağlantı.
 * Yalnız http modunda ve CEO görünümünde gösterilir (özet dahilidir; sayfa tarafı bunu garanti eder).
 */
export function DigestCard({ api }: { api?: DigestApi | undefined }) {
  const q = useQuery({
    queryKey: ['digest', 'this-week'],
    queryFn: async () => {
      const r = await (api ?? digestApi()).thisWeek()
      if (!r.ok) throw new Error(r.reason)
      return r.data
    },
  })
  if (q.isError) return null // kart destekleyici bilgidir: hata Panoyu bozmaz
  const d = q.data
  return (
    <section className="dg-card" aria-labelledby="dg-card-h">
      <div className="dg-card-h">
        <h2 id="dg-card-h">Bu hafta</h2>
        {d && <span className="dg-week">{d.week}</span>}
      </div>
      {!d ? (
        <Skeleton height={48} />
      ) : (
        <>
          <dl className="dg-stats" aria-label="Bu haftanın sayıları">
            <div><dt>Biten iş</dt><dd>{d.counts.completed}</dd></div>
            <div><dt>Verilen karar</dt><dd>{d.counts.decisions}</dd></div>
            <div><dt>Bekleyen</dt><dd>{d.counts.waiting}</dd></div>
          </dl>
          <p className="dg-link">
            {d.latest ? <Link to={`/raporlar/haftalik/${d.latest.id}`}>Son haftalık özet: {d.latest.week}</Link> : <Link to="/raporlar?k=haftalik">Haftalık özetler</Link>}
          </p>
        </>
      )}
    </section>
  )
}

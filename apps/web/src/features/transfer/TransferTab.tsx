import { useState } from 'react'
import { useAllProjects, useCustomerView } from '../../data'
import { DATA_SOURCE } from '../../repo'
import { Card, EmptyState, Segmented } from '../../ui'
import { ExportPanel } from './ExportPanel'
import { ImportPanel } from './ImportPanel'
import type { TransferApi } from './transferApi'
import '../dashboard/dashboard.css'

type Mode = 'export' | 'import'

/**
 * Ayarlar > Taşıma (spec-0008): projeleri ya da tüm örneği `.tabtab` paketine dışa aktarır, başka bir TabTab kurulumuna içe aktarır.
 * Yalnız CEO; müşteri görünümünde gizli. Adım adım kılavuz: Yardım > Taşıma.
 */
export function TransferTab({ api }: { api?: TransferApi }) {
  const customerView = useCustomerView()
  const { data: projects } = useAllProjects()
  const [mode, setMode] = useState<Mode>('export')
  if (customerView) return <EmptyState title="Taşıma müşteri görünümünde gizli" description="Müşteri görünümünü kapatın." />
  if (DATA_SOURCE !== 'http' && !api) return <EmptyState title="Taşıma gerçek sunucu ister" description="Örnek veri kipinde dışa/içe aktarma yoktur." />
  return (
    <Card aria-labelledby="tasima-h">
      <h2 id="tasima-h" className="dash-card-h u-font-size-14">Taşıma</h2>
      <p className="subtle">Bir projenin (ya da tüm kurulumun) bütün verisini tek dosyada başka bir bilgisayara taşıyın. Paket parola, oturum, ajan token'ı ve webhook/SMTP gizlilerini içermez.</p>
      <div className="u-margin-top-8">
        <Segmented<Mode> aria-label="Taşıma yönü" value={mode} onChange={setMode} options={[{ value: 'export', label: 'Dışa aktar' }, { value: 'import', label: 'İçe aktar' }]} />
      </div>
      <div className="u-margin-top-16">
        {mode === 'export' ? <ExportPanel projects={projects.map((p) => ({ id: p.id, code: p.key, title: p.title }))} {...(api ? { api } : {})} /> : <ImportPanel {...(api ? { api } : {})} />}
      </div>
    </Card>
  )
}

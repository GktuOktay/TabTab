import { Construction } from 'lucide-react'
import { PageHeader, type Crumb } from './PageHeader'
import { EmptyState } from './EmptyState'

/** Henüz yazılmamış ekranlar için "Yakında" sayfası. Ekran ajanı kendi dosyasında bunu kaldırır. */
export function PlaceholderPage({ title, crumbs, note }: { title: string; crumbs?: Crumb[]; note?: string }) {
  return (
    <>
      <PageHeader title={title} crumbs={crumbs} />
      <EmptyState icon={Construction} title="Yakında" description={note ?? 'Bu ekran henüz yapılmadı.'} />
    </>
  )
}

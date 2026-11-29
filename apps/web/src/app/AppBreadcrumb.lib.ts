import type { BreadcrumbItem } from '../ui'
import { guideTitle } from '../features/help/guideMeta'

/** Bölüm adları (adres parçası → görünen ad). */
const SECTION_LABEL: Record<string, string> = {
  isler: 'İşler',
  plan: 'Plan',
  ajanlar: 'Ajanlar',
  sorular: 'Sorular',
  kararlar: 'Kararlar',
  specler: "Spec'ler",
  belgeler: 'Belgeler',
  mimari: 'Mimari',
  raporlar: 'Raporlar',
  isterler: 'İsterler',
  teslimler: 'Teslimler',
  riskler: 'Riskler',
  projeler: 'Projeler',
  onaylar: 'Onaylar',
  bildirimler: 'Bildirimler',
  ayarlar: 'Ayarlar',
  yardim: 'Yardım',
  ara: 'Arama',
}
/** Kayıt kimliği olmayan alt sayfalar (bölüm → alt yol → etiket); kayıt çözümü yapılmaz. */
export const SUB_LABELS: Record<string, Record<string, string>> = {
  isler: { cycle: "Cycle'lar", moduller: 'Modüller' },
  kararlar: { zaman: 'Zaman çizelgesi' },
  ajanlar: { karne: 'Karne' },
  raporlar: { haftalik: 'Haftalık özet' },
  ayarlar: { guvenlik: 'Güvenlik' },
}
const PROJECT_TAB: Record<string, string> = { amac: 'Amaç', ayarlar: 'Ayarlar' }

/** Adres + kapsam (`?p=`) → sayfa yolu öğeleri. Saf işlev; adı çözülemeyen kayıt için kimlik gösterilir. */
export function crumbItems(opts: {
  segments: string[]
  tab: string | null
  scoped: (path: string) => string
  /** Tek projeye kapsamlıysa projesi. */
  scopeProject?: { id: string; title: string }
  /** Adresteki /projeler/:id projesinin adı. */
  routeProject?: string
  recordKey?: string
}): BreadcrumbItem[] {
  const { segments, tab, scoped, scopeProject, routeProject, recordKey } = opts
  const [section, second] = segments
  if (!section) return [{ label: 'Pano' }]
  if (section === '_kit') return [{ label: 'Bileşen kitabı' }]
  const label = SECTION_LABEL[section]
  if (!label) return []

  if (section === 'projeler') {
    if (!second) return [{ label }]
    const name = routeProject ?? second
    const t = tab ? PROJECT_TAB[tab] : undefined
    return t ? [{ label, to: '/projeler' }, { label: name, to: `/projeler/${second}` }, { label: t }] : [{ label, to: '/projeler' }, { label: name }]
  }

  const prefix: BreadcrumbItem[] = section !== 'ayarlar' && scopeProject ? [{ label: 'Projeler', to: '/projeler' }, { label: scopeProject.title, to: `/projeler/${scopeProject.id}` }] : []
  const home = scoped(`/${section}`)
  if (section === 'yardim') return second ? [{ label, to: '/yardim' }, { label: guideTitle(second) ?? second }] : [{ label }]
  if (!second) return [...prefix, { label }]
  const sub = SUB_LABELS[section]?.[second]
  if (sub) return [...prefix, { label, to: home }, { label: sub }]
  return [...prefix, { label, to: home }, { label: recordKey ?? second }]
}

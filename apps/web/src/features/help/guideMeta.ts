/** Yardım kılavuzlarının adresleri ve başlıkları. Ham markdown içermez (menü ve ekmek kırıntısı ana pakete girer). */
export interface GuideMeta {
  slug: string
  title: string
  /** Tek cümlelik, sade özet (kart ve liste için). */
  summary: string
  /** Kart simgesi: `icons.ts` içindeki bir ad (burada ad tutulur ki lucide ana pakete girmesin). */
  icon: string
}

export const GUIDE_META: GuideMeta[] = [
  { slug: 'kullanim', title: 'Kullanım kılavuzu', summary: 'Her gün ne yaparsın? Soruları cevapla, onayları ver.', icon: 'compass' },
  { slug: 'kurulum', title: 'Kurulum', summary: "TabTab'ı bilgisayarına kur. Tek komut yeter.", icon: 'download' },
  { slug: 'sss', title: 'Sık sorulan sorular', summary: 'Takıldığında önce buraya bak.', icon: 'circle-help' },
  { slug: 'mcp-baglantisi', title: 'MCP bağlantısı', summary: "Claude'u TabTab'a bağla. Tek düğme, tek komut.", icon: 'plug' },
  { slug: 'ajan-standardi', title: 'Ajan standardı', summary: 'Ajanların uyduğu kurallar. Önce 5 satırlık özet.', icon: 'bot' },
  { slug: 'api-anahtarlari', title: 'API anahtarları', summary: 'Token nedir, nasıl iptal edilir?', icon: 'key-round' },
  { slug: 'gecis', title: "Plane ve BookStack'ten geçiş", summary: "Eski araçlardaki verini TabTab'a al.", icon: 'arrow-right-left' },
  { slug: 'tasima', title: 'Başka bilgisayara taşıma', summary: "TabTab'ı ya da bir projeyi başka bilgisayara taşı.", icon: 'package' },
  { slug: 'runner', title: 'Runner kurulumu', summary: 'Sen yokken de ajanlar çalışsın.', icon: 'zap' },
  { slug: 'penpot', title: 'Penpot', summary: "Tasarımları TabTab'a bağla.", icon: 'pen-tool' },
]

export const DEFAULT_GUIDE = 'kullanim'
export const guideTitle = (slug: string): string | undefined => GUIDE_META.find((g) => g.slug === slug)?.title

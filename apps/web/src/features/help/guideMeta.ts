/** Yardım kılavuzlarının adresleri ve başlıkları. Ham markdown içermez (menü ve ekmek kırıntısı ana pakete girer). */
export interface GuideMeta {
  slug: string
  title: string
  summary: string
}

export const GUIDE_META: GuideMeta[] = [
  { slug: 'kullanim', title: 'Kullanım kılavuzu', summary: 'Kavramlar, günlük akış, imza, onay, kısayollar ve ayarlar.' },
  { slug: 'kurulum', title: 'Kurulum', summary: 'Docker, süper admin, yedek, güncelleme ve sorun giderme (Colima/CA/passkey isteğe bağlı).' },
  { slug: 'sss', title: 'Sık sorulan sorular', summary: 'Parola kaybı, isteğe bağlı passkey, yedek, güncelleme ve geçiş.' },
  { slug: 'mcp-baglantisi', title: 'MCP bağlantısı', summary: "Ajan token'ı, kapsamlar, güvenli kayıt ve hata kodları." },
  { slug: 'ajan-standardi', title: 'Ajan standardı', summary: 'Ajanların TabTab ile çalışma kuralı: oturum akışı, kilit, hangi kayıt, rapor ve git.' },
  { slug: 'api-anahtarlari', title: 'API anahtarları', summary: 'Token türleri, saklama, döndürme, webhook ve REST örnekleri.' },
  { slug: 'gecis', title: "Plane ve BookStack'ten geçiş", summary: 'Yedek, kuru çalıştırma, aktarım, doğrulama ve kapatma: adım adım.' },
  { slug: 'tasima', title: 'Başka bilgisayara taşıma', summary: 'Projeyi ya da tüm kurulumu .tabtab paketine al, başka TabTab\'a içe aktar: adım adım.' },
  { slug: 'runner', title: 'Runner kurulumu', summary: 'Runner\'ın TabTab anahtarı, Claude girişi, açma ve sorun giderme: adım adım.' },
  { slug: 'penpot', title: 'Penpot', summary: 'Penpot kurulumu ve TabTab ile ilişkisi.' },
]

export const DEFAULT_GUIDE = 'kullanim'
export const guideTitle = (slug: string): string | undefined => GUIDE_META.find((g) => g.slug === slug)?.title

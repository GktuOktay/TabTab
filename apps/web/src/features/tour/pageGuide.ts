/** Sayfa amaçlarının tek kaynağı: başlık yanındaki "?" açıklaması ve Başlangıç turu aynı metni kullanır. */
export type PageGuideId =
  | 'pano' | 'isler' | 'kanban' | 'plan' | 'ajanlar'
  | 'sorular' | 'kararlar' | 'specler' | 'belgeler' | 'mimari' | 'raporlar'
  | 'isterler' | 'teslimler' | 'riskler' | 'projeler' | 'ayarlar' | 'yardim'

export interface PageGuide {
  title: string
  /** Tek satır: tur listesinde sayfa adının yanında görünür. */
  short: string
  /** Sayfanın amacı (1-2 cümle). */
  purpose: string
  /** "Ne yaparsın" maddesi. */
  does: string
}

export const PAGE_GUIDE: Record<PageGuideId, PageGuide> = {
  pano: {
    title: 'Pano',
    short: 'Seni bekleyen her şey tek yerde.',
    purpose: 'Karar, onay ve iş bekleyen her şeyin tek yeri: cevap bekleyen sorular, imza isteyenler, ajan etkinliği ve son teslimler. Canlı güncellenir.',
    does: 'Güne buradan başla; listeyi yukarıdan aşağı temizle.',
  },
  isler: {
    title: 'İşler',
    short: 'Projedeki tüm işler; liste, tablo, takvim ya da zaman çizelgesi.',
    purpose: 'Projelerdeki tüm işler. Düzeni değiştirebilir, duruma ve kişiye göre süzebilirsin. Ajanlar uygun işi kendisi alır.',
    does: 'İş aç, süz, ayrıntısına gir.',
  },
  kanban: {
    title: 'Kanban',
    short: 'İşlerin durum sütunlarındaki görünümü.',
    purpose: 'İşler sayfasının kanban düzeni: kartlar durum sütunlarında durur, hangi işin hangi aşamada olduğu bir bakışta görünür.',
    does: 'Tıkanan sütunu fark et, karta girip ayrıntıya bak.',
  },
  plan: {
    title: 'Plan',
    short: 'Fazlar ve cycle\'lar; neyin ne zaman biteceği.',
    purpose: 'Kapsamdaki projelerin fazları ve haftalık cycle\'ları. Müşteri görünümünde ne teslim edileceği, ne zaman ve hangi aşamada olduğu gösterilir.',
    does: 'Bir faza ya da cycle\'a girip ona bağlı işleri aç.',
  },
  ajanlar: {
    title: 'Ajanlar',
    short: 'Yapay zekâ ajanlarını canlı izle.',
    purpose: 'Ajanlar işi kendisi alır: Yapılacak\'taki uygun işe kilit koyar, bitince bırakır. Burası canlı izleme ve müdahale ekranıdır.',
    does: 'Kimin neyle uğraştığına bak; gerekirse müdahale et, karneye göz at.',
  },
  sorular: {
    title: 'Sorular',
    short: 'Ajanların senden cevap beklediği sorular.',
    purpose: 'Kararını bekleyen ve cevaplanmış sorular; son güncellenen üstte. Cevabın ajana hemen iletilir.',
    does: 'Bekleyen soruları cevapla; kararlar bunlardan doğar.',
  },
  kararlar: {
    title: 'Kararlar',
    short: 'Verilmiş kararların değişmez kaydı.',
    purpose: 'Karar Kaydı yalnız eklenir: yerini alan karar eskisine bağlanır, eskisi silinmez.',
    does: 'Bir şeyin neden öyle yapıldığını buradan bul.',
  },
  specler: {
    title: 'Spec\'ler',
    short: 'İşe başlamadan önce imzaladığın şartnameler.',
    purpose: 'Taslak, kapı incelemeleri, imza bekliyor, imzalandı. İmza yalnız bu ekrandan, oturum açmış süper admin tarafından atılır.',
    does: 'İmza bekleyen spec\'i oku, uygunsa imzala.',
  },
  belgeler: {
    title: 'Belgeler',
    short: 'Kılavuz, analiz ve teknik notlar.',
    purpose: 'Kılavuzlar, analizler ve teknik notlar. Ajan aynı belgeleri okur ve yazar; her değişiklik yeni bir sürümdür.',
    does: 'Belge oku, yeni belge aç; ajan önerilerini kabul et ya da reddet.',
  },
  mimari: {
    title: 'Mimari',
    short: 'Sürümlü sistem diyagramları.',
    purpose: 'Sürümlü diyagramlar: her değişiklik yeni sürümdür, ajan değişiklikleri öneri olarak gelir.',
    does: 'Diyagramı incele, ajan önerisini kabul et ya da reddet.',
  },
  raporlar: {
    title: 'Raporlar',
    short: 'Ajan raporları ve haftalık özet.',
    purpose: 'Ajanların düzenli ve olay raporları, haftalık CEO özeti. Okuyunca işaretlersin; gerekirse bundan soru ya da iş açarsın.',
    does: 'Okunmamış raporları gözden geçir.',
  },
  isterler: {
    title: 'İsterler',
    short: 'Müşterinin istekleri ve durumları.',
    purpose: 'Her müşteri isteği için durum, bağlı hedef ve hangi teslimde olduğu. Satıra tıklayınca kabul ölçütleri açılır.',
    does: 'İsteğin karşılanıp karşılanmadığını ve nerede teslim edildiğini kontrol et.',
  },
  teslimler: {
    title: 'Teslimler',
    short: 'PR, CI sonucu, sürüm notu ve kanıtlar.',
    purpose: 'Yapılan işin müşteriye teslimi: PR, CI sonucu, sürüm notu ve kanıt ekleri.',
    does: 'Teslimin kanıtlarını gör, müşteriye göstereceğini seç.',
  },
  riskler: {
    title: 'Riskler',
    short: 'Olasılık ve etkiye göre riskler.',
    purpose: 'Riskler olasılık ve etkiye göre sıralanır; satıra tıklayınca ayrıntı açılır.',
    does: 'En yüksek riske bak, önlem iste.',
  },
  projeler: {
    title: 'Projeler',
    short: 'Tüm projeler, faz ilerlemesi ve bekleyenler.',
    purpose: 'Tüm projeler, faz ilerlemeleri ve bekleyenlerle birlikte; kart ya da liste olarak.',
    does: 'Bir projeye gir ya da yeni proje aç.',
  },
  ayarlar: {
    title: 'Ayarlar',
    short: 'Bildirim, görünüm, ajan, güvenlik ve yedek.',
    purpose: 'Bildirimler, görünüm, ajanlar ve token\'lar, ajan bağlantısı, güvenlik, onay politikaları, taşıma ve denetim kaydı.',
    does: 'Bildirimlerini, temayı ve ajan erişimini buradan ayarla.',
  },
  yardim: {
    title: 'Yardım',
    short: 'Sade kılavuzlar ve sık sorulan sorular.',
    purpose: 'Her şey sade anlatılır: ne işe yarar, ne yapmalısın.',
    does: 'Takılınca ara; turu buradan yeniden başlat.',
  },
}

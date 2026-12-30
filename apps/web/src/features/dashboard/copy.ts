/**
 * Anahtarlı TR metin tablosu (spec-0011 §4). Uygulamada i18n katmanı yok; testler anahtarla doğrular.
 * EN karşılıkları kopya destesinde referans olarak kalır.
 */
export const COPY = {
  'agents.token.scope.projects.label': 'Proje açma',
  'agents.token.scope.projects.help': 'Ajan onay beklemeden proje açar. Yalnız tüm projeler erişimiyle verilebilir.',
  'agents.token.scope.projects.error.allProjects': 'Proje açma için tüm projeler erişimi gerekir. Proje listesini boşaltın ya da bu kapsamı kaldırın.',
  'agents.token.scope.projects.error.ttl': 'Proje açma kapsamı en fazla 90 gün geçerli olabilir. Süreyi kısaltın ya da kapsamı kaldırın.',
  'policies.directCreate.row.label': 'Ajanın doğrudan proje açması',
  'policies.directCreate.mode.auto': 'Açık',
  'policies.directCreate.mode.gated': 'Kapalı (ajan yalnız istek açar)',
  'policies.directCreate.scope.readonly': 'Bu ayar yalnız genel kapsamda değiştirilir.',
  // spec-0018 copy deck (docs/kanit/0018-copy-deck.md); testte sabit olarak birebir doğrulanır (archive-copy.test.ts).
  'archive.action.archive': 'Arşivle',
  'archive.action.unarchive': 'Arşivden çıkar',
  'archive.confirm.title': 'Projeyi arşivle',
  'archive.confirm.body': '{code} arşivlenecek. Hiçbir kayıt silinmez. Proje listelerden, sayaçlardan, aramadan ve bildirimlerden çıkar ve salt okunur olur. İstediğiniz zaman arşivden çıkarabilirsiniz.',
  'archive.confirm.counts': 'Bu projede {questions} açık soru, {approvals} bekleyen onay/imza ve ajanlarca alınmış {claims} iş var.',
  'archive.confirm.countsNote': 'Bunlar arşivde bekler; arşivden çıkarana kadar cevaplanamaz ya da karara bağlanamaz. Alınmış işler serbest bırakılır.',
  'archive.confirm.none': 'Bu projede açık soru, bekleyen onay ya da alınmış iş yok.',
  'archive.confirm.submit': 'Arşivle',
  'archive.confirm.cancel': 'Vazgeç',
  'archive.preview.loading': 'Sayılar yükleniyor…',
  'archive.preview.error': 'Bekleyenlerin sayısı alınamadı. Yeniden deneyin; sayılar görünmeden arşivlenemez.',
  'archive.done': '{code} arşivlendi.',
  'archive.undone': '{code} arşivden çıkarıldı. Durumu: Aktif.',
  'archive.error.failed': 'Arşivleme yapılamadı. Yeniden deneyin.',
  'archive.banner': 'Bu proje arşivde ve salt okunur. Değişiklik yapmak için arşivden çıkarın.',
  'archive.filter.show': 'Arşivlenenleri göster',
  'archive.badge': 'Arşivli',
  'archive.empty': 'Arşivlenmiş proje yok.',
  'list.truncated': 'Liste çok büyük; tamamı yüklenemedi. Süzgeç kullanın.',
  'search.capped': 'Çok sayıda eşleşme var; en yeni {n} eşleşme arasından sıralandı. Aramayı daraltın.',
  'search.count.capped': '{n}+',
  'archive.link.label': 'Arşiv',
  // spec-0041 §4: ajan günlük kotası.
  'agents.quota.today': 'Bugün: {requests} istek, {writes} yazma',
  'agents.quota.unlimited': '. Günlük sınır yok.',
  'agents.quota.near': 'Kotaya yaklaştı',
  'agents.quota.full.requests': 'İstek kotası doldu',
  'agents.quota.full.writes': 'Yazma kotası doldu',
  'agents.quota.reset': 'Yenilenme: {time}',
  'agents.quota.week': 'Son 7 gün',
  'agents.quota.week.empty': 'Son 7 günde kullanım yok.',
  'agents.quota.col.day': 'Gün',
  'agents.quota.col.requests': 'İstek',
  'agents.quota.col.writes': 'Yazma',
  'agents.quota.edit': 'Sınırları düzenle',
  'agents.quota.field.requests': 'Günlük istek sınırı',
  'agents.quota.field.writes': 'Günlük yazma sınırı',
  'agents.quota.help': 'Boş bırakırsanız sınır olmaz.',
  'agents.quota.invalid': '1 ile 1.000.000 arasında bir tam sayı girin ya da boş bırakın.',
  'agents.quota.save': 'Kaydet',
  'agents.quota.cancel': 'Vazgeç',
  // spec-0042 §4: ajan soru kuralları.
  'agents.rules.label': 'Soru kuralları',
  'agents.rules.warn': 'Uyar: soru açılır, eksikler işaretlenir',
  'agents.rules.reject': 'Reddet: eksik soru açılmaz',
  'agents.rules.help': 'Yalnız bu ajanın yeni soruları etkilenir.',
  'agents.rules.saved': 'Soru kuralı güncellendi.',
  'agents.rules.failed': 'Soru kuralı kaydedilemedi. Tekrar deneyin.',
  // spec-0044 copy deck (docs/kanit/0044-metin.md).
  'audit.queued.label': 'Kuyruktan',
  'audit.queued.claim': 'Ajanın beyanı: {when}',
} as const

export type CopyKey = keyof typeof COPY
export const t = (key: CopyKey): string => COPY[key]
/** `{ad}` yer tutucularını doldurur. */
export const tf = (key: CopyKey, vars: Record<string, string | number>): string => COPY[key].replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m))

/** Ekran okuyucu etiketleri (kopya destesi, A11y sütunu). */
export const A11Y = {
  'policies.directCreate.mode.auto': 'Ajanın doğrudan proje açması: açık',
  'policies.directCreate.mode.gated': 'Ajanın doğrudan proje açması: kapalı, ajan yalnız istek açar',
  'audit.queued.label': 'Kuyruktan gelen satır',
  'audit.queued.claim.a11y': 'Ajanın beyan ettiği zaman: {when}. Bu sunucu saati değildir.',
} as const

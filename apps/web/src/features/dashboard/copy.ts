/**
 * Anahtarlı TR metin tablosu (spec-0011 §4, docs/kanit/0011-copy-deck.md). Uygulamada i18n katmanı yok; testler anahtarla doğrular.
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
} as const

export type CopyKey = keyof typeof COPY
export const t = (key: CopyKey): string => COPY[key]

/** Ekran okuyucu etiketleri (kopya destesi, A11y sütunu). */
export const A11Y = {
  'policies.directCreate.mode.auto': 'Ajanın doğrudan proje açması: açık',
  'policies.directCreate.mode.gated': 'Ajanın doğrudan proje açması: kapalı, ajan yalnız istek açar',
} as const

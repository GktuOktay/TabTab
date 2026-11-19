import type { DocKindDb } from './repo.js'

// WP-5 / F-69: belge şablonları (sunucuda sabit liste). Gövdeler düz markdown; mermaid bloğu istemcide çizilir.

export interface DocTemplateDef {
  id: string
  name: string
  kind: DocKindDb
  description: string
  title: string
  body: string
}

export const DOC_TEMPLATES: readonly DocTemplateDef[] = [
  {
    id: 'adr',
    name: 'ADR (mimari karar)',
    kind: 'adr',
    description: 'Bağlam, karar, sonuçlar.',
    title: 'ADR: karar başlığı',
    body: '# ADR: karar başlığı\n\n**Durum:** önerildi\n\n## Bağlam\n\nHangi sorunu çözüyoruz, hangi kısıtlar var?\n\n## Karar\n\nNe yapılacak?\n\n## Seçenekler\n\n- Seçenek A\n- Seçenek B\n\n## Sonuçlar\n\nOlumlu ve olumsuz etkiler.\n',
  },
  {
    id: 'spec',
    name: 'Spec',
    kind: 'belge',
    description: 'Amaç, kapsam, kabul ölçütleri.',
    title: 'Spec: başlık',
    body: '# Spec: başlık\n\n## Amaç\n\n## Kapsam\n\n- Dahil:\n- Dışında:\n\n## Kabul ölçütleri\n\n- [ ] Ölçüt 1\n- [ ] Ölçüt 2\n\n## Açık sorular\n\n',
  },
  {
    id: 'toplanti-notu',
    name: 'Toplantı notu',
    kind: 'rapor',
    description: 'Katılımcılar, gündem, kararlar, eylemler.',
    title: 'Toplantı notu',
    body: '# Toplantı notu\n\n**Tarih:** \n**Katılımcılar:** \n\n## Gündem\n\n- \n\n## Kararlar\n\n- \n\n## Eylemler\n\n- [ ] Kim: ne, ne zamana kadar\n',
  },
  {
    id: 'musteri-ozeti',
    name: 'Müşteri özeti',
    kind: 'rapor',
    description: 'Müşteriye gösterilecek durum özeti.',
    title: 'Müşteri özeti',
    body: '# Müşteri özeti\n\n## Bu dönem tamamlananlar\n\n- \n\n## Sıradakiler\n\n- \n\n## Sizden beklenenler\n\n- \n\n## Riskler ve notlar\n\n',
  },
  {
    id: 'teknik-plan',
    name: 'Teknik plan',
    kind: 'plan',
    description: 'Yaklaşım, adımlar, riskler.',
    title: 'Teknik plan',
    body: '# Teknik plan\n\n## Yaklaşım\n\n```mermaid\nflowchart LR\n  A[Başla] --> B[Bitir]\n```\n\n## Adımlar\n\n1. \n\n## Riskler\n\n- \n',
  },
  {
    id: 'durum-raporu',
    name: 'Durum raporu',
    kind: 'rapor',
    description: 'Haftalık durum.',
    title: 'Durum raporu',
    body: '# Durum raporu\n\n## Özet\n\n## Bitenler\n\n- \n\n## Devam edenler\n\n- \n\n## Engeller\n\n- \n',
  },
  {
    id: 'sekans-diyagrami',
    name: 'Sekans diyagramı',
    kind: 'belge',
    description: 'Katılımcılar arası mesaj akışı (mermaid sequenceDiagram).',
    title: 'Sekans diyagramı',
    body: '# Sekans diyagramı\n\n```mermaid\nsequenceDiagram\n  participant K as Kullanıcı\n  participant S as Sunucu\n  participant D as Veritabanı\n  K->>S: İstek\n  S->>D: Sorgu\n  D-->>S: Sonuç\n  S-->>K: Yanıt\n```\n\n## Notlar\n\n',
  },
  {
    id: 'surum-notu',
    name: 'Sürüm notu',
    kind: 'rapor',
    description: 'Yeni özellikler ve düzeltmeler.',
    title: 'Sürüm notu',
    body: '# Sürüm notu\n\n## Yenilikler\n\n- \n\n## Düzeltmeler\n\n- \n\n## Bilinen sorunlar\n\n- \n',
  },
]

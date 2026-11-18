import type { Delivery, Doc, Expectation, Report, Requirement, Risk } from '@tabtab/domain'
import { base } from './util'

/** İster → amaçtaki hedefin sırası (Goal.objectives dizini). */
const OBJECTIVE: Record<string, number> = { '1': 1, '2': 2, '3': 0, '4': 1, '5': 0, '6': 1, '7': 0, '8': 1 }

const R = (n: string, projectId: string, title: string, status: Requirement['status'], goalId: string | null, deliveryId: string | null, acceptance: string[], created: number, phaseId: string | null, from: string[] = []): Requirement => ({
  ...base({ id: `ist-${n}`, key: `İST-${n}`, title, projectId, phaseId, visibility: 'customer', created, from: [`${projectId}-goal`, ...from] }),
  status,
  goalId,
  objectiveId: goalId ? (OBJECTIVE[n] ?? null) : null,
  deliveryId,
  acceptance,
  requestedBy: 'ceo',
})

export const requirements: Requirement[] = [
  R('1', 'sr', 'Müşteri kendi siparişlerini görebilsin', 'planned', 'sr-goal', null, ['Müşteri girişle siparişlerini listeler', 'Sipariş durumu anlık görünür'], 60 * 24 * 30, 'sr-f2', ['s-15']),
  R('2', 'sr', 'Yedekten geri dönüş 30 dakikanın altında', 'in_progress', 'sr-goal', null, ['Tatbikatta geri dönüş süresi ölçülür', 'Süre 30 dakikanın altında'], 60 * 24 * 25, 'sr-f1', ['s-16']),
  R('3', 'sr', 'Yetkisiz giriş denemesi engellensin', 'delivered', 'sr-goal', 'dl-1', ['Artan bekleme süresi', 'Denemeler günlüğe yazılır'], 60 * 24 * 40, 'sr-f1', ['s-11']),
  R('4', 'ia', 'Haftalık rapor e-postayla gelsin', 'in_progress', 'ia-goal', null, ['Pazartesi 08:00 gönderim', 'PDF eki'], 60 * 24 * 20, 'ia-f2'),
  R('5', 'ia', 'Hesabımı silebileyim', 'delivered', 'ia-goal', 'dl-2', ['30 gün içinde geri alınabilir'], 60 * 24 * 30, 'ia-f2', ['s-9']),
  R('6', 'tw', 'Aylık maliyeti önceden göreyim', 'new', 'tw-goal', null, ['Tahmini maliyet panoda görünür'], 60 * 24 * 5, 'tw-f1'),
  R('7', 'tt', 'Bana soru gelince hemen göreyim', 'in_progress', 'tt-goal', null, ['Üst çubukta sayaç', 'Anlık bildirim'], 60 * 24 * 12, 'tt-f1', ['s-4']),
  R('8', 'tt', 'Spec\'i telefondan imzalayabileyim', 'new', 'tt-goal', null, ['Passkey ile imza', '375 px ekranda çalışır'], 60 * 24 * 3, 'tt-f1', ['s-3']),
]

const K = (n: string, projectId: string, phaseId: string, title: string, status: Risk['status'], p: number, i: number, mitigation: string, owner: string | null, created: number): Risk => ({
  ...base({ id: `risk-${n}`, key: `RİSK-${n}`, title, projectId, phaseId, created }),
  status,
  probability: p,
  impact: i,
  mitigation,
  ownerId: owner,
})

export const risks: Risk[] = [
  K('1', 'sr', 'sr-f1', 'Docker soketi üzerinden konteyner kaçışı', 'mitigating', 3, 5, 'İzin listeli socket proxy (spec-0004).', 'appsec', 60 * 24 * 6),
  K('2', 'sr', 'sr-f1', 'Yedekler tek diskte; disk arızasında veri kaybı', 'open', 3, 5, 'Yedek hedefi kararı (S-16) ve harici kopya.', 'devops-sre', 60 * 24 * 4),
  K('3', 'ia', 'ia-f2', 'Instagram API politika değişikliği', 'accepted', 2, 4, 'Değişiklik duyurularını izle; veri toplamayı soyutla.', 'software-architect', 60 * 24 * 40),
  K('4', 'tw', 'tw-f1', 'Kota aşımı beklenmedik maliyet doğurur', 'mitigating', 4, 3, 'Kota sayacı ve otomatik durdurma.', 'software-architect', 60 * 24 * 9),
  K('5', 'tt', 'tt-f1', 'Prototipin gerçek veriyle davranışı farklı olabilir', 'open', 3, 2, 'Backend şeması erken taslaklanır.', 'software-architect', 60 * 24 * 3),
  K('6', 'tt', 'tt-f2', 'Passkey desteği olmayan tarayıcılar', 'open', 2, 3, 'Yedek imza yöntemi (cihaz PIN\'i) değerlendirilecek.', 'appsec', 60 * 24 * 2),
]

const L = (n: number, projectId: string, phaseId: string, title: string, status: Delivery['status'], ci: Delivery['ci'], version: string, pr: string | null, notes: string, created: number): Delivery => ({
  ...base({ id: `dl-${n}`, key: `TSL-${n}`, title, projectId, phaseId, visibility: status === 'delivered' ? 'customer' : 'internal', created }),
  status,
  repo: `~/Desktop/Projects/${{ sr: 'SR.IMS', ia: 'InstaAnalytic', tw: 'TwitterAnalytic', tt: 'TabTab' }[projectId]}`,
  pr,
  ci,
  version,
  releaseNotes: notes,
})

export const deliveries: Delivery[] = [
  L(1, 'sr', 'sr-f1', 'v0.3.0 · giriş sınırlaması', 'delivered', 'passed', 'v0.3.0', '#128', '- Artan bekleme süreli giriş\n- Hatalı giriş günlüğü', 60 * 24 * 2),
  L(2, 'ia', 'ia-f2', 'v1.4.0 · hesap silme', 'delivered', 'passed', 'v1.4.0', '#77', '- Hesap silme için 30 gün bekleme\n- Bildirim e-postası', 60 * 24 * 9),
  L(3, 'sr', 'sr-f1', 'v0.4.0 · Docker proxy', 'in_review', 'running', 'v0.4.0', '#131', '- İzin listeli socket proxy\n- Salt okunur kök dosya sistemi', 60 * 3),
  L(4, 'tt', 'tt-f1', 'v0.1.0 · prototip', 'planned', 'none', 'v0.1.0', null, '- Temel bileşenler ve kabuk', 60 * 24),
]

const RP = (n: number, projectId: string, phaseId: string | null, title: string, author: string, status: Report['status'], body: string, att: string[], created: number): Report => ({
  ...base({ id: `rp-${n}`, key: `RPR-${n}`, title, projectId, phaseId, created }),
  status,
  authorId: author,
  body,
  attachments: att,
})

export const reports: Report[] = [
  RP(4, 'sr', 'sr-f1', 'SRI-42 QA raporu', 'qa-engineer', 'unread', '## Sonuç\n\n18 kabul ölçütünün 18\'i kanıtlandı.\n\n## Notlar\n\nİzin listesi dışı çıkış testleri geçti.', ['qa-sri-42.txt'], 90),
  RP(3, 'sr', 'sr-f1', 'Haftalık durum: F1 Stabilizasyon', 'delivery-manager', 'unread', '## Özet\n\nFaz %62. Kritik yol: spec-0004 imzası.\n\n## Riskler\n\nYedek hedefi kararı bekliyor (S-16).', [], 60 * 6),
  RP(2, 'ia', 'ia-f2', 'Rapor şablonu karşılaştırması', 'business-analyst', 'read', '## Karşılaştırma\n\nÜç şablon denendi; sade olan seçildi.', [], 60 * 24 * 3),
  RP(1, 'tw', 'tw-f1', 'API maliyet tahmini', 'business-analyst', 'read', '## Tahmin\n\nAylık tahmini maliyet kota planına göre değişir.', ['maliyet.csv'], 60 * 24 * 6),
]

const DC = (id: string, projectId: string, title: string, parentId: string | null, isFolder: boolean, body: string, created: number, phaseId: string | null = null, visibility: 'customer' | 'internal' = 'internal'): Doc => ({
  ...base({ id, key: id.toUpperCase(), title, projectId, phaseId, visibility, created }),
  status: 'published',
  parentId,
  isFolder,
  body,
})

export const docs: Doc[] = [
  DC('doc-sr-analiz', 'sr', 'Analiz', null, true, '', 60 * 24 * 60),
  DC('doc-sr-saha', 'sr', 'Saha ziyareti notları', 'doc-sr-analiz', false, '## Gözlemler\n\n- Paylaşılan cihazlar\n- Vardiya değişiminde oturum açık kalıyor', 60 * 24 * 50, 'sr-f1'),
  DC('doc-sr-yedek', 'sr', 'Yedekleme kılavuzu', null, false, '## Yedek alma\n\n1. Betiği çalıştırın\n2. Çıktıyı doğrulayın', 60 * 24 * 20, 'sr-f1', 'customer'),
  DC('doc-ia-sablon', 'ia', 'Rapor şablonu rehberi', null, false, '## Şablon\n\nSade, tek sayfa, yorum önce.', 60 * 24 * 15, 'ia-f2'),
  DC('doc-tt-token', 'tt', 'Tasarım token\'ları', null, false, '## Renk\n\nRenkler Atlassian Design System\'den uyarlanmıştır.', 60 * 24 * 4, 'tt-f1'),
  DC('doc-tt-arch', 'tt', 'Mimari taslak', null, false, '## Katmanlar\n\nÖn yüz, API, ajan çalıştırıcı.', 60 * 24 * 6, 'tt-f1'),
]

const B = (n: number, projectId: string, phaseId: string | null, kind: Expectation['kind'], title: string, hint: string, to: string, from: string[], created: number, visibility: 'customer' | 'internal' = 'internal'): Expectation => ({
  ...base({ id: `b-${n}`, key: `B-${n}`, title, projectId, phaseId, visibility, created, from }),
  status: 'open',
  kind,
  hint,
  to,
  note: '',
  doneAt: null,
})

/** "Beklenenler": CEO'dan beklenen, karar ya da onay olmayan işler. */
export const expectations: Expectation[] = [
  B(1, 'sr', 'sr-f1', 'takildi', 'react-engineer takıldı: SRI-51 · giriş ekranı hata durumları', '47 dk bekliyor', '/p/sr/ajanlar', ['react-engineer'], 47),
  B(2, 'sr', 'sr-f1', 'engel', 'SRI-51 engelli: Giriş ekranı hata durumları', 'Engeli kaldırın', '/p/sr/plan', ['sri-51'], 60 * 2, 'customer'),
  B(3, 'sr', 'sr-f1', 'rapor', 'SRI-42 QA raporu', 'qa-engineer raporu', '/p/sr/raporlar', ['rp-4'], 90),
  B(4, 'sr', 'sr-f1', 'rapor', 'Haftalık durum: F1 Stabilizasyon', 'delivery-manager raporu', '/p/sr/raporlar', ['rp-3'], 60 * 6),
]

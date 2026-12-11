import type { AppNotification, ChatMessage } from '@tabtab/domain'
import { ago } from './util'

type Line = [author: string, text: string]

function thread(projectId: string, prefix: string, startMinutesAgo: number, lines: Line[]): ChatMessage[] {
  return lines.map(([author, text], i) => ({
    id: `${prefix}-${i + 1}`,
    projectId,
    author,
    text,
    createdAt: ago(startMinutesAgo - i * 7),
  }))
}

export const chat: ChatMessage[] = [
  ...thread('sr', 'm-sr', 60 * 26, [
    ['ceo', 'Giriş ekranındaki hata durumları bu hafta bitsin mi?'],
    ['react-engineer', 'SRI-51 üzerindeyim; boş ve hata durumunu bitirdim, çevrimdışı kaldı.'],
    ['ceo', 'Tamam. Çevrimdışıyı müşteriye açık mı yapıyoruz?'],
    ['business-analyst', 'Evet, SRI-51 müşteriye açık görevlerden; çevrimdışı iletisi de müşteri planında görünecek.'],
    ['ceo', 'Docker sorusunu (S-14) ne zaman cevaplamam gerekiyor?'],
    ['appsec', 'spec-0004 imzası bu cevaba bağlı değil artık; öneri proxy, imzadan önce cevaplarsanız iyi olur.'],
    ['ceo', 'Peki, bugün bakarım.'],
    ['qa-engineer', 'SRI-42 için 18 ölçütün 18\'ini kanıtladım, rapor hazır.'],
    ['ceo', 'Raporu okudum, teşekkürler.'],
    ['delivery-manager', 'Faz durumu: F1 %62. Kritik yol spec-0004 imzası ve SRI-43.'],
    ['ceo', 'Yedekleme hedefi için ne öneriyorsunuz?'],
    ['qa-engineer', 'NAS öneriyorum; yerel disk arızasında yedek de gider. S-16\'da seçenekler var.'],
    ['ceo', 'NAS maliyeti ne kadar?'],
    ['business-analyst', 'Giriş seviyesi bir cihaz yeterli; fiyatı S-16 sayfasına ekledim.'],
    ['ceo', 'Müşteri portalı için e-posta girişi bana yeterli görünüyor.'],
    ['business-analyst', 'S-15\'e yazın isterseniz; spec-0005 buna göre netleşir.'],
    ['ceo', 'Bugün soruları toplu cevaplayacağım.'],
    ['software-architect', 'Cevaplar gelince ADR kayıtlarını ben açarım.'],
    ['ceo', 'SRI-51 hâlâ takılı mı?'],
    ['react-engineer', 'İki denemede testi geçiremedim; hata iletisi bileşenindeki odak sorununa bakıyorum.'],
    ['ceo', 'Gerekirse bana söyle, birlikte bakarız.'],
    ['devops-sre', 'SRI-43 için salt okunur kök dosya sistemini açtım; CI koşuyor.'],
    ['ceo', 'Push için onay isteyecek misiniz?'],
    ['devops-sre', 'Evet, Onaylar\'a düştü (ONY-4).'],
    ['ceo', 'Bakıyorum.'],
    ['spec-critic', 'spec-0005\'te S-15 açık olduğu için kabul ölçütleri eksik, uyarı bıraktım.'],
    ['business-analyst', 'Cevap gelince 0.4 sürümünü hazırlarım.'],
    ['ceo', 'Anlaşıldı, teşekkürler.'],
  ]),
  ...thread('tt', 'm-tt', 60 * 8, [
    ['ceo', 'Prototipte hangi ekran önce hazır olur?'],
    ['react-engineer', 'Kabuk ve ortak bileşenler hazır; sonra Sorular ve Spec ekranları.'],
    ['ceo', 'Sorular ekranında toplu cevaplama olacak mı?'],
    ['business-analyst', 'Soru turu görünümü: ilerleme 3/7, önceki/sonraki ile.'],
    ['ceo', 'Güzel. Bildirimler üç ayrı kutu olsun.'],
    ['react-engineer', 'Üst çubukta üç ayrı sayaç var; bildirim merkezi sekmeli.'],
    ['ceo', 'Müşteri görünümü her ekranda açılıp kapanıyor mu?'],
    ['react-engineer', 'Sol menünün altındaki anahtar ile; açıkken yalnız müşteriye açık kayıtlar.'],
    ['ceo', 'Hareket ayarı da olsun.'],
    ['react-engineer', 'Tam, Azaltılmış, Kapalı; durum çubuğundan ve hesap menüsünden değişiyor.'],
    ['software-architect', 'Backend şemasını prototip bitince çıkarırım; mock tipleri iyi bir başlangıç.'],
    ['ceo', 'Tamamdır.'],
  ]),
]

const N = (n: number, kind: AppNotification['kind'], title: string, meta: string, projectId: string, minutes: number, read: boolean, to: string, recordId: string | null, extra: Partial<AppNotification> = {}): AppNotification => ({
  id: `n-${n}`,
  kind,
  title,
  meta,
  projectId,
  visibility: 'internal',
  read,
  urgent: false,
  to,
  recordId,
  createdAt: ago(minutes),
  ...extra,
})

/** Genel kanal (`projectId: 'genel'`): tüm projeleri ilgilendiren ajan mesajları. */
export const generalChat: ChatMessage[] = [
  { id: 'g-1', projectId: 'genel', author: 'delivery-manager', text: 'Haftalık özet: 4 projede toplam 5 açık soru, 2 bekleyen onay var.', createdAt: ago(60 * 5) },
  { id: 'g-2', projectId: 'genel', author: 'software-architect', text: 'Atlas Stok dağıtım diyagramını güncelledim; Docker erişimi için bir değişiklik önerim var.', createdAt: ago(60 * 3), diagramId: 'sr-dagitim' },
  { id: 'g-3', projectId: 'genel', author: 'qa-engineer', text: 'Tüm projelerde gece testleri geçti.', createdAt: ago(40) },
]

export const notifications: AppNotification[] = [
  N(30, 'soru', 'S-16 · Yedekleme hedefi yerel disk mi, NAS mı?', 'qa-engineer · Atlas Stok', 'sr', 25, false, '/p/sr/sorular/s-16', 's-16'),
  N(29, 'soru', 'S-15 · Müşteri portalında giriş e-posta mı, telefon mu?', 'business-analyst · Atlas Stok', 'sr', 40, false, '/p/sr/sorular/s-15', 's-15'),
  N(28, 'onay', 'spec-0004 v1.2 imzanızı bekliyor', 'delivery-manager · Atlas Stok', 'sr', 15, false, '/onaylar', 'ap-5', { urgent: true }),
  N(27, 'soru', 'S-14 · Ajanların Docker erişimi nasıl sınırlansın?', 'appsec · Atlas Stok', 'sr', 55, false, '/p/sr/sorular/s-14', 's-14'),
  N(26, 'bildirim', 'QA geçti · SRI-42', 'qa-engineer · 18/18 ölçüt', 'sr', 90, false, '/p/sr/plan', 'sri-42', { tone: 'success' }),
  N(25, 'bildirim', 'Ajan takıldı · SRI-51', 'react-engineer · 2 denemede testi geçiremedi', 'sr', 120, false, '/p/sr/ajanlar', 'sri-51', { tone: 'danger', urgent: true }),
  N(24, 'onay', 'main dalına push izni (SRI-43)', 'devops-sre · Atlas Stok', 'sr', 60 * 3, false, '/onaylar', 'ap-4', { urgent: true }),
  N(23, 'bildirim', 'CI koşuyor · v0.4.0', 'devops-sre · Atlas Stok', 'sr', 60 * 3 + 10, false, '/p/sr/teslimler', 'dl-3', { tone: 'info' }),
  N(22, 'soru', 'S-7 · Prototipte kayıtlı görünümler kalıcı olsun mu?', 'react-engineer · TabTab', 'tt', 60 * 3, false, '/p/tt/sorular/s-7', 's-7'),
  N(21, 'bildirim', 'spec-0005 sürüm 0.3', 'business-analyst · Atlas Stok', 'sr', 18, true, '/p/sr/specler/spec-0005', 'spec-0005', { tone: 'info' }),
  N(20, 'bildirim', 'Haftalık durum raporu hazır', 'delivery-manager · Atlas Stok', 'sr', 60 * 6, true, '/p/sr/raporlar', 'rp-3', { tone: 'info' }),
  N(19, 'bildirim', 'Teslim · v0.3.0 sürümü', 'devops-sre · Atlas Stok', 'sr', 60 * 28, true, '/p/sr/teslimler', 'dl-1', { tone: 'success', visibility: 'customer' }),
  N(18, 'soru', 'S-13 · Yedekler kaç gün saklansın?', 'business-analyst · Atlas Stok', 'sr', 60 * 5, false, '/p/sr/sorular/s-13', 's-13'),
  N(17, 'onay', 'Eski rapor arşivinin silinmesi', 'devops-sre · Güney Analiz', 'ia', 60 * 24, false, '/onaylar', 'ap-3', { urgent: true }),
  N(16, 'soru', 'S-5 · API kotası aşılınca ne olsun?', 'software-architect · Kuzey Panel', 'tw', 60 * 24 * 2, false, '/p/tw/sorular/s-5', 's-5'),
  N(15, 'soru', 'S-3 · Spec imzası hangi yöntemle atılsın?', 'appsec · TabTab', 'tt', 60 * 24, false, '/p/tt/sorular/s-3', 's-3'),
  N(14, 'bildirim', 'Haftalık rapor şablonu seçildi', 'business-analyst · Güney Analiz', 'ia', 60 * 24 * 3, true, '/p/ia/raporlar', 'rp-2', { tone: 'info' }),
  N(13, 'bildirim', 'ADR-6 önerildi · kota davranışı', 'software-architect · Kuzey Panel', 'tw', 60 * 24 * 7, true, '/p/tw/kararlar/adr-6', 'adr-6', { tone: 'info' }),
  N(12, 'bildirim', 'Kota sayacı çalışıyor', 'software-architect · Kuzey Panel', 'tw', 60 * 24 * 3, true, '/p/tw/plan', 'twi-5', { tone: 'success' }),
  N(11, 'bildirim', 'Hesap silme teslim edildi · v1.4.0', 'devops-sre · Güney Analiz', 'ia', 60 * 24 * 9, true, '/p/ia/teslimler', 'dl-2', { tone: 'success', visibility: 'customer' }),
  N(10, 'bildirim', 'spec-0002 imzalandı', 'delivery-manager · TabTab', 'tt', 60 * 24, true, '/p/tt/specler/spec-0002', 'spec-0002', { tone: 'success' }),
  N(9, 'bildirim', 'Prototip yayını onaylandı', 'devops-sre · TabTab', 'tt', 60 * 30, true, '/onaylar', 'ap-2', { tone: 'success' }),
  N(8, 'bildirim', 'Yeni görev · TTB-8 Backend şeması taslağı', 'software-architect · TabTab', 'tt', 60 * 24 * 2, true, '/p/tt/plan', 'ttb-8', { tone: 'info' }),
  N(7, 'bildirim', 'CI düştü · SRI-48 (düzeltildi)', 'react-engineer · Atlas Stok', 'sr', 60 * 24 * 2, true, '/p/sr/teslimler', 'sri-48', { tone: 'danger' }),
  N(6, 'bildirim', 'Ajan sizden bahsetti · S-14', 'appsec · Atlas Stok', 'sr', 60 * 4, false, '/p/sr/sorular/s-14', 's-14', { tone: 'info' }),
  N(5, 'bildirim', 'Risk güncellendi · RİSK-2 yedekler tek diskte', 'devops-sre · Atlas Stok', 'sr', 60 * 24 * 3, true, '/p/sr/riskler', 'risk-2', { tone: 'warning' }),
  N(4, 'bildirim', 'Yeni belge · Yedekleme kılavuzu', 'business-analyst · Atlas Stok', 'sr', 60 * 24 * 20, true, '/p/sr/belgeler/doc-sr-yedek', 'doc-sr-yedek', { tone: 'info' }),
  N(3, 'bildirim', 'S-12 karara bağlandı · ADR-4', 'software-architect · Atlas Stok', 'sr', 60 * 24 * 3, true, '/p/sr/kararlar/adr-4', 'adr-4', { tone: 'info' }),
  N(2, 'bildirim', 'TTB-1 tamamlandı', 'react-engineer · TabTab', 'tt', 60 * 24 * 3, true, '/p/tt/plan', 'ttb-1', { tone: 'success' }),
  N(1, 'bildirim', 'TabTab\'a hoş geldiniz', 'sistem · TabTab', 'tt', 60 * 24 * 30, true, '/p/tt/ozet', null, { tone: 'info', visibility: 'customer' }),
]

import type { Agent, BaseRecord, Goal, Phase, Project, WorkPackage } from '@tabtab/domain'
import { base, day } from './util'

export const agents: Agent[] = [
  { id: 'business-analyst', role: 'business-analyst', short: 'BA', color: '#206A83', status: 'working', paused: false, currentTaskId: null, currentLabel: 'spec-0005 · müşteri portalı girişi', minutes: 18 },
  { id: 'software-architect', role: 'software-architect', short: 'AR', color: '#0C66E4', status: 'idle', paused: false, currentTaskId: null, currentLabel: null, minutes: 0 },
  { id: 'qa-engineer', role: 'qa-engineer', short: 'QA', color: '#1F845A', status: 'working', paused: false, currentTaskId: 'sri-42', currentLabel: 'SRI-42 · kabul ölçütleri', minutes: 4 },
  { id: 'appsec', role: 'appsec', short: 'SEC', color: '#A54800', status: 'working', paused: false, currentTaskId: null, currentLabel: 'spec-0004 · güvenlik kapısı', minutes: 12 },
  { id: 'react-engineer', role: 'react-engineer', short: 'RE', color: '#5E4DB2', status: 'stuck', paused: false, currentTaskId: 'sri-51', currentLabel: 'SRI-51 · giriş ekranı hata durumları', minutes: 47 },
  { id: 'devops-sre', role: 'devops-sre', short: 'DO', color: '#626F86', status: 'idle', paused: false, currentTaskId: null, currentLabel: null, minutes: 0 },
  { id: 'delivery-manager', role: 'delivery-manager', short: 'DM', color: '#943D73', status: 'idle', paused: false, currentTaskId: null, currentLabel: null, minutes: 0 },
  { id: 'spec-critic', role: 'spec-critic', short: 'SC', color: '#7F5F01', status: 'idle', paused: false, currentTaskId: null, currentLabel: null, minutes: 0 },
]

type ProjectExtra = Pick<Project, 'client' | 'startDate' | 'targetDate' | 'agents' | 'tags' | 'externalLinks'> & { status?: Project['status'] }

const P = (id: string, key: string, name: string, short: string, color: string, description: string, repo: string, activePhaseId: string, x: ProjectExtra): Project => ({
  ...base({ id, key, title: name, projectId: id, phaseId: activePhaseId, visibility: 'customer', created: 60 * 24 * 120 }),
  short,
  color,
  logo: null,
  description,
  repo,
  activePhaseId,
  ...x,
  status: x.status ?? 'active',
})

export const projects: Project[] = [
  P('sr', 'SRI', 'SR.IMS', 'SR', '#0C66E4', 'Sahadaki sevkiyat ve stok yönetim sistemi; müşteri portalı ve sertleştirme çalışması sürüyor.', '~/Desktop/Projects/SR.IMS', 'sr-f1', {
    client: 'Sahra Lojistik A.Ş.', startDate: day(-120), targetDate: day(75), agents: ['business-analyst', 'react-engineer', 'qa-engineer', 'appsec'], tags: ['.NET', 'React', 'Lojistik'],
    externalLinks: [{ label: 'Canlı site', url: 'https://ims.sahra.example' }, { label: 'Hata takibi', url: 'https://tracker.sahra.example/sri' }],
  }),
  P('ia', 'IAN', 'InstaAnalytic', 'IA', '#1F845A', 'Instagram hesapları için analiz ve haftalık rapor üreten servis.', '~/Desktop/Projects/InstaAnalytic', 'ia-f2', {
    client: 'Mavi Dalga Ajans', startDate: day(-90), targetDate: day(30), agents: ['business-analyst', 'software-architect', 'qa-engineer'], tags: ['Analitik', 'Rapor'],
    externalLinks: [{ label: 'Canlı site', url: 'https://instaanalytic.example' }],
  }),
  P('tw', 'TWI', 'TwitterAnalytic', 'TW', '#A54800', 'X (Twitter) etkileşim analizi; API kotası ve maliyet önde gelen konu.', '~/Desktop/Projects/TwitterAnalytic', 'tw-f1', {
    client: 'Mavi Dalga Ajans', status: 'paused', startDate: day(-60), targetDate: day(80), agents: ['software-architect', 'devops-sre'], tags: ['Analitik', 'API'],
    externalLinks: [{ label: 'API dokümanı', url: 'https://docs.x.example/api' }],
  }),
  P('tt', 'TTB', 'TabTab', 'TT', '#206A83', 'CEO kısaca ister, ajanlar işi açar: proje, soru, spec ve ajan yönetim arayüzü.', '~/Desktop/Projects/TabTab', 'tt-f1', {
    client: 'Dahili', startDate: day(-30), targetDate: day(70), agents: ['react-engineer', 'software-architect', 'delivery-manager'], tags: ['Dahili', 'React', 'Prototip'],
    externalLinks: [{ label: 'Prototip', url: 'http://localhost:5179' }],
  }),
]

const F = (id: string, projectId: string, key: string, title: string, status: Phase['status'], progress: number, start: number, end: number, customerSummary: string): Phase => ({
  ...base({ id, key, title, projectId, phaseId: id, visibility: 'customer' }),
  status,
  progress,
  start: day(start),
  end: day(end),
  customerSummary,
})

export const phases: Phase[] = [
  F('sr-f1', 'sr', 'F1', 'Stabilizasyon', 'active', 62, -40, 14, 'Mevcut sistemin güvenli ve kararlı hâle getirilmesi.'),
  F('sr-f2', 'sr', 'F2', 'Müşteri portalı', 'planned', 0, 15, 75, 'Müşterilerin kendi siparişlerini görebildiği portal.'),
  F('ia-f1', 'ia', 'F1', 'Veri toplama', 'done', 100, -90, -30, 'Hesap verilerinin düzenli toplanması.'),
  F('ia-f2', 'ia', 'F2', 'Raporlar', 'active', 45, -29, 30, 'Haftalık ve aylık raporların otomatik üretimi.'),
  F('tw-f1', 'tw', 'F1', 'API entegrasyonu', 'active', 30, -20, 25, 'Veri kaynağı bağlantısı ve kota yönetimi.'),
  F('tw-f2', 'tw', 'F2', 'Panolar', 'planned', 0, 26, 80, 'Etkileşim panoları.'),
  F('tt-f1', 'tt', 'F1', 'Prototip', 'active', 55, -5, 10, 'Ekranların mock veriyle tasarlanması.'),
  F('tt-f2', 'tt', 'F2', 'Backend', 'planned', 0, 11, 50, 'Gerçek sunucu ve veri kalıcılığı.'),
  F('tt-f3', 'tt', 'F3', 'Dağıtım', 'planned', 0, 51, 70, 'Kurulum ve sürüm süreci.'),
]

const W = (id: string, projectId: string, key: string, title: string, phaseId: string, status: WorkPackage['status']): WorkPackage => ({
  ...base({ id, key, title, projectId, phaseId, visibility: 'internal' }),
  status,
  paused: false,
})

export const workPackages: WorkPackage[] = [
  W('sr-wp1', 'sr', 'SRI-WP1', 'Ajan sınırı ve Docker erişimi', 'sr-f1', 'active'),
  W('sr-wp2', 'sr', 'SRI-WP2', 'Giriş ve oturum sağlamlaştırma', 'sr-f1', 'active'),
  W('sr-wp3', 'sr', 'SRI-WP3', 'Portal giriş akışı', 'sr-f2', 'planned'),
  W('ia-wp1', 'ia', 'IAN-WP1', 'Haftalık rapor şablonu', 'ia-f2', 'active'),
  W('tw-wp1', 'tw', 'TWI-WP1', 'Kota ve yeniden deneme', 'tw-f1', 'active'),
  W('tt-wp1', 'tt', 'TTB-WP1', 'Temel bileşenler ve kabuk', 'tt-f1', 'active'),
]

/** Eski görev biçimi: seed/issues.ts bunu Issue'ya dönüştürür. */
export interface LegacyTask extends BaseRecord {
  status: 'todo' | 'doing' | 'review' | 'done' | 'blocked'
  workPackageId: string | null
  assigneeId: string | null
  priority: 'low' | 'normal' | 'high' | 'urgent'
  estimateHours: number
  specRef: string | null
  paused: boolean
  start: string
  due: string
  subtasks: Array<{ id: string; title: string; done: boolean }>
}

const subs = (...t: Array<[string, boolean]>) => t.map(([title, done], i) => ({ id: `s${i}`, title, done }))

const T = (
  n: string,
  projectId: string,
  title: string,
  status: LegacyTask['status'],
  phaseId: string,
  wp: string | null,
  assignee: string | null,
  priority: LegacyTask['priority'],
  est: number,
  specRef: string | null,
  startD: number,
  dueD: number,
  visibility: 'customer' | 'internal' = 'internal',
  s: Array<[string, boolean]> = [],
): LegacyTask => ({
  ...base({ id: n.toLowerCase(), key: n, title, projectId, phaseId, visibility, created: 60 * 24 * 10, updated: 90 }),
  status,
  workPackageId: wp,
  assigneeId: assignee,
  priority,
  estimateHours: est,
  specRef,
  paused: false,
  start: day(startD),
  due: day(dueD),
  subtasks: subs(...s),
})

const rawTasks: LegacyTask[] = [
  T('SRI-42', 'sr', 'Docker allowlist kabul ölçütleri', 'review', 'sr-f1', 'sr-wp1', 'qa-engineer', 'high', 6, 'spec-0003 · AS-4', -6, 1, 'internal', [['Ölçütler yazıldı', true], ['Kanıt toplandı', true], ['Rapor', false]]),
  T('SRI-43', 'sr', 'Ajan konteynerlerinde salt okunur kök dosya sistemi', 'doing', 'sr-f1', 'sr-wp1', 'devops-sre', 'high', 8, 'spec-0004 · AS-2', -3, 4),
  T('SRI-44', 'sr', 'Ağ erişimi için çıkış kuralları', 'todo', 'sr-f1', 'sr-wp1', null, 'normal', 5, 'spec-0004 · AS-3', 2, 8),
  T('SRI-45', 'sr', 'Gizli değerler için ortam dışı depo', 'todo', 'sr-f1', 'sr-wp1', null, 'high', 6, 'spec-0004 · AS-5', 3, 9),
  T('SRI-46', 'sr', 'Oturum süresi ve yenileme kuralları', 'done', 'sr-f1', 'sr-wp2', 'react-engineer', 'normal', 4, 'spec-0003 · AS-7', -12, -6, 'customer'),
  T('SRI-47', 'sr', 'Parola sıfırlama e-postası şablonu', 'done', 'sr-f1', 'sr-wp2', 'react-engineer', 'low', 2, null, -10, -8, 'customer'),
  T('SRI-48', 'sr', 'Başarısız giriş sınırlaması', 'doing', 'sr-f1', 'sr-wp2', 'react-engineer', 'high', 5, 'spec-0003 · AS-8', -4, 2, 'customer', [['Sunucu sınırı', true], ['Arayüz iletisi', false]]),
  T('SRI-51', 'sr', 'Giriş ekranı hata durumları', 'blocked', 'sr-f1', 'sr-wp2', 'react-engineer', 'urgent', 4, 'spec-0003 · AS-7', -2, 1, 'customer', [['Boş durum', true], ['Hata durumu', false], ['Çevrimdışı', false]]),
  T('SRI-52', 'sr', 'Yedekleme betiği doğrulaması', 'review', 'sr-f1', null, 'qa-engineer', 'normal', 3, null, -5, 0),
  T('SRI-60', 'sr', 'Portal giriş akışı taslak ekranları', 'todo', 'sr-f2', 'sr-wp3', 'business-analyst', 'normal', 10, 'spec-0005 · AS-1', 15, 25, 'customer'),
  T('IAN-14', 'ia', 'Haftalık rapor PDF şablonu', 'doing', 'ia-f2', 'ia-wp1', 'react-engineer', 'normal', 8, null, -6, 3, 'customer'),
  T('IAN-15', 'ia', 'Grafik aralığı seçici', 'todo', 'ia-f2', 'ia-wp1', null, 'low', 4, null, 2, 9, 'customer'),
  T('IAN-16', 'ia', 'Hesap silme için 30 günlük bekleme', 'done', 'ia-f2', null, 'appsec', 'high', 5, null, -14, -7),
  T('IAN-17', 'ia', 'Rapor e-postası gönderimi', 'todo', 'ia-f2', 'ia-wp1', null, 'normal', 6, null, 4, 14, 'customer'),
  T('TWI-5', 'tw', 'API kota sayacı', 'doing', 'tw-f1', 'tw-wp1', 'software-architect', 'high', 6, null, -4, 5),
  T('TWI-6', 'tw', 'Kota aşımında kuyruk ve yeniden deneme', 'todo', 'tw-f1', 'tw-wp1', null, 'high', 8, null, 3, 12),
  T('TWI-7', 'tw', 'Maliyet tahmin tablosu', 'review', 'tw-f1', null, 'business-analyst', 'normal', 3, null, -8, -1, 'customer'),
  T('TTB-1', 'tt', 'Vite + React iskeleti ve token\'lar', 'done', 'tt-f1', 'tt-wp1', 'react-engineer', 'high', 6, 'spec-0002 · AS-1', -5, -3),
  T('TTB-2', 'tt', 'Ortak bileşen kütüphanesi', 'doing', 'tt-f1', 'tt-wp1', 'react-engineer', 'high', 16, 'spec-0002 · AS-2', -3, 2, 'internal', [['Düğme ve girdiler', true], ['FilterBar', true], ['DataTable', true], ['README', false]]),
  T('TTB-3', 'tt', 'Uygulama kabuğu (üst çubuk, menü, durum çubuğu)', 'doing', 'tt-f1', 'tt-wp1', 'react-engineer', 'high', 10, 'spec-0002 · AS-3', -3, 2),
  T('TTB-4', 'tt', 'Sorular liste ve detay ekranı', 'todo', 'tt-f1', null, null, 'high', 12, 'spec-0002 · AS-4', 1, 6),
  T('TTB-5', 'tt', 'Spec detay ve imza akışı', 'todo', 'tt-f1', null, null, 'high', 12, 'spec-0002 · AS-5', 1, 6),
  T('TTB-6', 'tt', 'Plan: pano, liste, gantt', 'todo', 'tt-f1', null, null, 'normal', 14, 'spec-0002 · AS-6', 2, 8),
  T('TTB-7', 'tt', 'Sohbet ve mimari canvas', 'todo', 'tt-f1', null, null, 'normal', 16, 'spec-0002 · AS-7', 2, 9),
  T('TTB-8', 'tt', 'Backend şeması taslağı', 'todo', 'tt-f2', null, 'software-architect', 'normal', 8, null, 12, 18),
]

/** Görev → teslim bağı (Task.links.to içine teslim id'si). */
const DELIVERY_OF: Record<string, string> = { 'SRI-46': 'dl-1', 'SRI-47': 'dl-1', 'IAN-16': 'dl-2', 'SRI-42': 'dl-3', 'SRI-43': 'dl-3', 'TTB-1': 'dl-4', 'TTB-2': 'dl-4', 'TTB-3': 'dl-4' }

export const legacyTasks: LegacyTask[] = rawTasks.map((t) => (DELIVERY_OF[t.key] ? { ...t, links: { ...t.links, to: [...t.links.to, DELIVERY_OF[t.key]] } } : t))

const G = (projectId: string, purpose: string, objectives: string[], principles: string[], successCriteria: string[]): Goal => ({
  ...base({ id: `${projectId}-goal`, key: `${projectId.toUpperCase()}-AMAÇ`, title: 'Proje amacı', projectId, visibility: 'customer', created: 60 * 24 * 100, updated: 60 * 24 * 7 }),
  status: 'active',
  purpose,
  objectives,
  principles,
  successCriteria,
})

export const goals: Goal[] = [
  G('sr', 'Sahadaki ekiplerin stok ve sevkiyatı tek ekrandan, kesintisiz ve güvenli yönetmesi.', ['Sistemi güvenli ve kararlı hâle getirmek', 'Müşterilerin kendi siparişini izleyebilmesi', 'Yedekleme ve kurtarmanın güvenilir olması'], ['Önce güvenlik, sonra özellik', 'Her değişiklik geri alınabilir olsun', 'Müşteri verisi yalnız gerektiği kadar tutulur'], ['Aylık plansız kesinti en fazla 1', 'Yedekten geri dönüş 30 dakikadan kısa', 'Müşteri portalı ilk ay 50 aktif kullanıcı']),
  G('ia', 'Instagram hesap sahiplerine, ne olduğunu anlatan haftalık rapor vermek.', ['Verinin her gün eksiksiz toplanması', 'Raporların otomatik ve okunur olması'], ['Rapor sade olsun; sayı yığını değil yorum', 'Kullanıcı verisi silinebilir olsun'], ['Rapor üretimi 2 dakikanın altında', 'Haftalık rapor açılma oranı %60']),
  G('tw', 'X hesapları için etkileşim analizi sunmak; kota ve maliyeti kontrol altında tutmak.', ['API kotasını aşmadan veri çekmek', 'Maliyeti öngörülebilir kılmak'], ['Kota her zaman görünür olsun', 'Hata durumunda veri kaybı olmasın'], ['Aylık maliyet bütçe sınırı içinde', 'Kota aşımı kaynaklı veri kaybı sıfır']),
  G('tt', 'CEO\'nun kısa istekleriyle ajanların işi açıp yürüttüğü, her kararın izlenebildiği bir yönetim arayüzü.', ['Karar bekleyen her şeyin tek yerde görünmesi', 'Spec imzasının güvenli ve izlenebilir olması', 'Ajanların ne yaptığının canlı görülmesi'], ['Düz, ne olduğunu söyleyen adlar', 'CEO yalnız karar verir; ajan sayfayı yazar', 'Her ekranda boş, yükleniyor ve hata durumu'], ['Soruya cevap 3 tıklamadan az', 'İmza akışı 1 dakikadan kısa', 'Tüm listeler aynı süzgeç ve sayfalama']),
]

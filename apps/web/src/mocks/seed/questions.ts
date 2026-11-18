import type { Comment, Decision, Question, QuestionOption } from '@tabtab/domain'
import { ago, base } from './util'

const o = (id: string, label: string, pros: string, cons: string): QuestionOption => ({ id, label, pros, cons })

interface QInit {
  n: number
  projectId: string
  phaseId: string
  title: string
  status: Question['status']
  askedBy: string
  body: string
  options: QuestionOption[]
  rec: string | null
  created: number
  visibility?: 'customer' | 'internal'
  round?: string
  answer?: { optionId: string | null; comment: string; custom?: string; at: number }
  comments?: Comment[]
  decisionId?: string
  from?: string[]
  to?: string[]
}

const Q = (i: QInit): Question => ({
  ...base({ id: `s-${i.n}`, key: `S-${i.n}`, title: i.title, projectId: i.projectId, phaseId: i.phaseId, visibility: i.visibility ?? 'internal', created: i.created, updated: i.answer ? i.answer.at : i.created, from: i.from, to: i.to }),
  status: i.status,
  askedBy: i.askedBy,
  body: i.body,
  options: i.options,
  recommendedOptionId: i.rec,
  answer: i.answer ? { optionId: i.answer.optionId, custom: i.answer.custom, comment: i.answer.comment, by: 'ceo', at: ago(i.answer.at) } : null,
  comments: i.comments ?? [],
  roundId: i.round ?? null,
  decisionId: i.decisionId ?? null,
})

export const questions: Question[] = [
  Q({ n: 16, projectId: 'sr', phaseId: 'sr-f1', title: 'Yedekleme hedefi yerel disk mi, NAS mı?', status: 'open', askedBy: 'qa-engineer', created: 25, round: 'r-sr-1', body: '## Bağlam\n\nYedekleme betiği doğrulanırken hedefin tek bir yerel disk olduğu görüldü. Disk arızasında hem veri hem yedek gider.\n\n## Seçenekler\n\nNAS ek donanım ve ağ ayarı ister; yerel disk + haftalık harici kopya ucuzdur ama elle adım içerir.', options: [o('a', 'NAS', 'Ayrı cihaz, otomatik, anlık kopya', 'Donanım maliyeti, ağ bağımlılığı'), o('b', 'Yerel disk + haftalık harici kopya', 'Ek maliyet yok', 'Elle adım, kopyalar arasında veri kaybı penceresi'), o('c', 'Bulut nesne deposu', 'Ayrı konum, büyür', 'Aylık ücret, veri yurt dışına çıkabilir')], rec: 'a', from: ['sri-52'] }),
  Q({ n: 15, projectId: 'sr', phaseId: 'sr-f2', title: 'Müşteri portalında giriş e-posta mı, telefon mu?', status: 'open', askedBy: 'business-analyst', created: 40, round: 'r-sr-1', visibility: 'customer', body: '## Bağlam\n\nMüşteri portalında giriş yöntemi seçilecek. Seçim KVKK kapsamında kişisel veri saklamayı etkiler.\n\n## Seçenekler\n\n- **E-posta + tek kullanımlık kod**: kurulumu kolay, ek ücret yok.\n- **Telefon + SMS**: ücretli sağlayıcı gerekir, telefon numarası saklanır.', options: [o('a', 'E-posta + tek kullanımlık kod', 'Kurulumu kolay, ücret yok', 'E-posta ele geçirilirse risk'), o('b', 'Telefon + SMS', 'Müşteriler alışkın', 'Ücretli, telefon verisi saklanır')], rec: 'a', from: ['spec-0005'], to: ['spec-0005'] }),
  Q({ n: 14, projectId: 'sr', phaseId: 'sr-f1', title: 'Ajanların Docker erişimi nasıl sınırlansın?', status: 'open', askedBy: 'appsec', created: 55, round: 'r-sr-1', body: '## Bağlam\n\nAjan konteynerleri host Docker soketine erişirse konteynerden çıkış mümkün olur.\n\n```text\n/var/run/docker.sock -> bağlı (şu an)\n```\n\n## Öneri\n\nSokete doğrudan erişim yerine izin listeli bir proxy kullanmak.', options: [o('a', 'Socket proxy + izin listesi', 'Yalnız gerekli çağrılar açık', 'Ek servis, kurulum'), o('b', 'Rootless Docker', 'Host kökü korunur', 'Bazı özellikler çalışmaz'), o('c', 'Erişimi tamamen kaldır', 'En güvenli', 'Ajanlar imaj derleyemez')], rec: 'a', from: ['spec-0004'], to: ['spec-0004'], comments: [{ id: 'c1', author: 'software-architect', text: 'Proxy seçeneği ADR-0008 ile uyumlu.', at: ago(30) }] }),
  Q({ n: 13, projectId: 'sr', phaseId: 'sr-f1', title: 'Yedekler kaç gün saklansın?', status: 'open', askedBy: 'business-analyst', created: 60 * 5, body: 'Saklama süresi depolama maliyetini ve geri dönüş penceresini belirler.', options: [o('a', '14 gün', 'Düşük maliyet', 'Geç fark edilen hata kurtarılamaz'), o('b', '30 gün', 'Dengeli', 'Orta maliyet'), o('c', '90 gün', 'Geniş pencere', 'Depolama üç katı')], rec: 'b' }),
  Q({ n: 12, projectId: 'sr', phaseId: 'sr-f1', title: 'spec-0003 kapsamı bölünsün mü?', status: 'decided', askedBy: 'business-analyst', created: 60 * 24 * 4, body: 'Acil sertleştirme spec\'i hem ağ hem oturum konularını içeriyor.', options: [o('a', 'İki spec\'e böl', 'Küçük, hızlı imza', 'İki imza turu'), o('b', 'Tek spec kalsın', 'Tek tur', 'Uzun inceleme')], rec: 'a', answer: { optionId: 'a', comment: 'Bölelim; ağ konusu ayrı gitsin.', at: 60 * 24 * 3 }, decisionId: 'adr-4', to: ['spec-0004'] }),
  Q({ n: 11, projectId: 'sr', phaseId: 'sr-f1', title: 'Başarısız girişte hesap kilitlensin mi?', status: 'answered', askedBy: 'appsec', created: 60 * 24 * 6, visibility: 'customer', body: 'Kaba kuvvet saldırılarına karşı kilitleme ile kullanıcı deneyimi arasında denge.', options: [o('a', '5 denemede 15 dk kilit', 'Basit', 'Kullanıcıyı kilitleyebilir'), o('b', 'Artan bekleme süresi', 'Daha adil', 'Biraz karmaşık')], rec: 'b', answer: { optionId: 'b', comment: 'Artan bekleme olsun.', at: 60 * 24 * 5 } }),
  Q({ n: 10, projectId: 'sr', phaseId: 'sr-f1', title: 'Oturum süresi ne kadar olsun?', status: 'decided', askedBy: 'appsec', created: 60 * 24 * 9, visibility: 'customer', body: 'Sahada paylaşılan cihazlar var.', options: [o('a', '8 saat', 'Vardiya boyu', 'Paylaşılan cihazda risk'), o('b', '1 saat boşta kalınca', 'Güvenli', 'Sık giriş')], rec: 'b', answer: { optionId: 'b', comment: '', at: 60 * 24 * 8 }, decisionId: 'adr-3' }),
  Q({ n: 9, projectId: 'ia', phaseId: 'ia-f2', title: 'Hesap silme 30 gün beklesin mi?', status: 'decided', askedBy: 'appsec', created: 60 * 24 * 12, body: 'Yanlışlıkla silmeyi geri alabilmek için bekleme dönemi.', options: [o('a', '30 gün bekle', 'Geri alınabilir', 'Veri daha uzun tutulur'), o('b', 'Hemen sil', 'KVKK için net', 'Geri dönüş yok')], rec: 'a', answer: { optionId: 'a', comment: '30 gün tamam.', at: 60 * 24 * 11 }, decisionId: 'adr-5' }),
  Q({ n: 8, projectId: 'ia', phaseId: 'ia-f2', title: 'Grafikler haftalık mı aylık mı?', status: 'answered', askedBy: 'business-analyst', created: 60 * 24 * 14, visibility: 'customer', body: 'Rapordaki ana grafik aralığı.', options: [o('a', 'Haftalık', 'Güncel', 'Gürültülü'), o('b', 'Aylık', 'Eğilim net', 'Geç görünür')], rec: 'a', answer: { optionId: null, custom: 'Varsayılan haftalık, kullanıcı aylığa geçebilsin.', comment: '', at: 60 * 24 * 13 } }),
  Q({ n: 7, projectId: 'tt', phaseId: 'tt-f1', title: 'Prototipte kayıtlı görünümler kalıcı olsun mu?', status: 'open', askedBy: 'react-engineer', created: 60 * 3, body: 'Mock aşamasında kayıtlı görünümler tarayıcıda (localStorage) tutulabilir ya da yalnız oturumda kalır.', options: [o('a', 'localStorage', 'Demoda kalıcı', 'Backend gelince taşınmalı'), o('b', 'Yalnız oturum', 'Basit', 'Yenileyince kaybolur')], rec: 'a' }),
  Q({ n: 6, projectId: 'tw', phaseId: 'tw-f1', title: 'Kota dolunca veri çekme durup beklesin mi?', status: 'decided', askedBy: 'software-architect', created: 60 * 24 * 8, body: 'Kota aşımında davranış.', options: [o('a', 'Durup sıfırlanmayı bekle', 'Ek maliyet yok', 'Veri gecikir'), o('b', 'Ücretli kotayı otomatik aç', 'Kesinti yok', 'Beklenmedik maliyet')], rec: 'a', answer: { optionId: 'a', comment: 'Para harcama.', at: 60 * 24 * 7 }, decisionId: 'adr-6' }),
  Q({ n: 5, projectId: 'tw', phaseId: 'tw-f1', title: 'API kotası aşılınca ne olsun?', status: 'open', askedBy: 'software-architect', created: 60 * 24 * 2, body: 'Kota aşımında kullanıcıya ne gösterilecek ve istekler nasıl kuyruğa alınacak?', options: [o('a', 'Kuyruğa al, kullanıcıya gecikme göster', 'Veri kaybı yok', 'Panolar eski görünür'), o('b', 'İsteği reddet, hata göster', 'Basit', 'Kullanıcı tekrar dener')], rec: 'a' }),
  Q({ n: 4, projectId: 'tt', phaseId: 'tt-f1', title: 'Bildirim sesi açık mı gelsin?', status: 'decided', askedBy: 'business-analyst', created: 60 * 24 * 20, body: 'Masaüstü bildirimlerinde ses varsayılanı.', options: [o('a', 'Kapalı, kullanıcı açar', 'Sessiz', 'Acil kaçabilir'), o('b', 'Yalnız acil olanlar sesli', 'Dengeli', 'Ayar gerekir')], rec: 'b', answer: { optionId: 'b', comment: '', at: 60 * 24 * 19 }, decisionId: 'adr-2' }),
  Q({ n: 3, projectId: 'tt', phaseId: 'tt-f1', title: 'Spec imzası hangi yöntemle atılsın?', status: 'open', askedBy: 'appsec', created: 60 * 24, body: 'İmza bir onay düğmesinden fazlası olmalı: kim, ne zaman, hangi sürüm.', options: [o('a', 'Passkey (WebAuthn)', 'Güçlü kimlik, parolasız', 'Cihaz bağımlı'), o('b', 'Parola + onay', 'Her yerde çalışır', 'Zayıf kanıt')], rec: 'a' }),
  Q({ n: 2, projectId: 'tt', phaseId: 'tt-f1', title: 'Token kasası nerede dursun?', status: 'answered', askedBy: 'appsec', created: 60 * 24 * 25, body: 'Gizli değerlerin saklanacağı yer.', options: [o('a', 'İşletim sistemi anahtar zinciri', 'Hazır', 'Platforma bağlı'), o('b', 'Şifreli dosya', 'Taşınabilir', 'Anahtarı yönetmek gerekir')], rec: 'a', answer: { optionId: 'a', comment: 'Anahtar zinciri.', at: 60 * 24 * 24 } }),
]

const dopt = (id: string, label: string, summary: string) => ({ id, label, summary })

interface DInit {
  n: number
  projectId: string
  phaseId: string
  title: string
  status: Decision['status']
  kind: Decision['kind']
  context: string
  options: Array<{ id: string; label: string; summary: string }>
  criteria: string[]
  scores: Record<string, number[]>
  chosen: string | null
  rationale: string
  consequences: string
  created: number
  src?: string
  supersededBy?: string
  visibility?: 'customer' | 'internal'
}

const D = (i: DInit): Decision => ({
  ...base({ id: `adr-${i.n}`, key: `ADR-${i.n}`, title: i.title, projectId: i.projectId, phaseId: i.phaseId, visibility: i.visibility ?? 'internal', created: i.created, from: i.src ? [i.src] : [] }),
  status: i.status,
  kind: i.kind,
  context: i.context,
  options: i.options.map((x) => dopt(x.id, x.label, x.summary)),
  criteria: i.criteria,
  scores: i.scores,
  chosenOptionId: i.chosen,
  rationale: i.rationale,
  consequences: i.consequences,
  supersededBy: i.supersededBy ?? null,
  sourceQuestionId: i.src ?? null,
  comments: [],
})

export const decisions: Decision[] = [
  D({ n: 2, projectId: 'tt', phaseId: 'tt-f1', title: 'Bildirim sesi yalnız acil olanlarda', status: 'accepted', kind: 'karar', created: 60 * 24 * 19, src: 's-4', context: 'Bildirim sesi hem dikkat dağıtır hem de acil olayı kaçırtabilir.', options: [{ id: 'a', label: 'Kapalı', summary: 'Hiç ses yok' }, { id: 'b', label: 'Yalnız acil', summary: 'Onay ve takılma sesli' }], criteria: ['Dikkat dağıtma', 'Acil olayı kaçırma', 'Ayar yükü'], scores: { a: [5, 2, 5], b: [4, 5, 3] }, chosen: 'b', rationale: 'Acil olayın kaçırılması maliyeti, küçük ayar yükünden büyük.', consequences: 'Bildirim ayarlarında önem sütunu eklenir.' }),
  D({ n: 3, projectId: 'sr', phaseId: 'sr-f1', title: 'Boşta kalınca 1 saatte oturum kapanır', status: 'accepted', kind: 'adr', created: 60 * 24 * 8, src: 's-10', visibility: 'customer', context: 'Sahada cihazlar paylaşılıyor; açık oturum yetkisiz erişime yol açabilir.', options: [{ id: 'a', label: '8 saat sabit', summary: 'Vardiya boyu' }, { id: 'b', label: '1 saat boşta', summary: 'Hareketsizlikte kapanır' }], criteria: ['Güvenlik', 'Kullanım kolaylığı', 'Uygulama maliyeti'], scores: { a: [2, 5, 5], b: [5, 3, 4] }, chosen: 'b', rationale: 'Paylaşılan cihaz riski, sık giriş rahatsızlığından daha ağır.', consequences: 'Oturum yenileme uç noktası ve arayüzde süre uyarısı gerekir.' }),
  D({ n: 4, projectId: 'sr', phaseId: 'sr-f1', title: 'Acil sertleştirme iki spec\'e bölünür', status: 'accepted', kind: 'karar', created: 60 * 24 * 3, src: 's-12', context: 'Tek spec hem ağ hem oturum konularını taşıyor; inceleme uzuyor.', options: [{ id: 'a', label: 'İki spec', summary: 'spec-0003 oturum, spec-0004 ajan sınırı' }, { id: 'b', label: 'Tek spec', summary: 'Mevcut hâl' }], criteria: ['İmza hızı', 'İzlenebilirlik', 'Yönetim yükü'], scores: { a: [5, 5, 3], b: [2, 3, 5] }, chosen: 'a', rationale: 'Küçük spec daha hızlı imzalanır ve ayrı izlenir.', consequences: 'spec-0004 açıldı; görevler yeniden bağlandı.' }),
  D({ n: 5, projectId: 'ia', phaseId: 'ia-f2', title: 'Hesap silme 30 gün bekler', status: 'accepted', kind: 'adr', created: 60 * 24 * 11, src: 's-9', context: 'Kullanıcı yanlışlıkla hesabını silebilir; KVKK silme hakkı da korunmalı.', options: [{ id: 'a', label: '30 gün bekleme', summary: 'Pasifleştir, süre sonunda sil' }, { id: 'b', label: 'Anında silme', summary: 'Geri dönüş yok' }], criteria: ['Geri alınabilirlik', 'KVKK uyumu', 'Basitlik'], scores: { a: [5, 4, 3], b: [1, 5, 5] }, chosen: 'a', rationale: 'Bekleme süresi bilgilendirmeyle birlikte KVKK ile uyumlu sayılır.', consequences: 'Zamanlanmış silme işi ve e-posta bildirimi eklenir.' }),
  D({ n: 6, projectId: 'tw', phaseId: 'tw-f1', title: 'Kota dolunca bekle, ücretli kotaya geçme', status: 'proposed', kind: 'adr', created: 60 * 24 * 7, src: 's-6', context: 'API kotası dolunca veri çekme davranışı belirlenmeli.', options: [{ id: 'a', label: 'Bekle', summary: 'Sıfırlanmayı bekle' }, { id: 'b', label: 'Ücretli aç', summary: 'Otomatik üst paket' }], criteria: ['Maliyet öngörüsü', 'Veri gecikmesi', 'Karmaşıklık'], scores: { a: [5, 2, 4], b: [1, 5, 2] }, chosen: null, rationale: 'Öneri: bekle. CEO kabulü bekleniyor.', consequences: 'Kuyruk ve yeniden deneme mekanizması gerekir.' }),
  D({ n: 1, projectId: 'tt', phaseId: 'tt-f1', title: 'Ön yüz: Vite + React, düz CSS', status: 'superseded', kind: 'adr', created: 60 * 24 * 22, supersededBy: 'adr-7', context: 'Prototip hızlı kurulmalı; stil sistemi tasarım token\'larına bağlı olmalı.', options: [{ id: 'a', label: 'Tailwind', summary: 'Hızlı, sınıf tabanlı' }, { id: 'b', label: 'Düz CSS + token', summary: 'Tasarım dosyasıyla birebir' }], criteria: ['Tasarım uyumu', 'Hız', 'Bağımlılık'], scores: { a: [3, 5, 2], b: [5, 3, 5] }, chosen: 'b', rationale: 'Tasarım token dosyası zaten düz CSS; kopyalamak yeter.', consequences: 'Bileşenler sınıf adlarıyla tokens.css\'e bağlanır.' }),
  D({ n: 7, projectId: 'tt', phaseId: 'tt-f1', title: 'Ön yüz: düz CSS, bileşen başına sınıf adları + lucide ikonları', status: 'accepted', kind: 'adr', created: 60 * 24 * 6, context: 'ADR-1 ikon seçimini açık bırakmıştı; ikon seti de belirlenmeli.', options: [{ id: 'a', label: 'lucide-react', summary: '1.75 çizgi, tasarım diliyle uyumlu' }, { id: 'b', label: 'Özel SVG seti', summary: 'Tam kontrol, emek' }], criteria: ['Tasarım uyumu', 'Emek', 'Paket boyu'], scores: { a: [4, 5, 4], b: [5, 1, 5] }, chosen: 'a', rationale: 'lucide çizgi kalınlığı tasarımla uyuyor; yalnız logo özel.', consequences: 'İkonlar tek tek içe aktarılır (ağaç sallama).' }),
]

import { sha256Hex } from '../auth/crypto.js'
import type { Logger } from 'pino'
import { AGENCY_GATE_AGENT_ID, AGENCY_GATE_SCOPES, WORKER_AGENT_SCOPES, type Clock as DomainClock, type GateName, type Principal, type Scope } from '@tabtab/domain'
import { AuditService } from '../audit/service.js'
import type { Clock } from '../clock.js'
import { domainClock } from '../clock.js'
import type { Config } from '../config.js'
import type { Db } from '../db/connection.js'
import { ulidIdGen } from '../ids.js'
import { NotificationService } from '../notifications/service.js'
import { createServices, type Services } from '../services.js'
import { runInContext, type AsyncDb } from '../db/async.js'
import type { WriteCtx } from '../core/tx.js'
import type { AnchorSpool } from '../audit/anchor-spool.js'
import { verifyChain } from '../audit/verify.js'
import { tabtabTopology } from '../docs/topology-templates.js'

// `cli.js demo-seed` (spec-0001 §14.3, T-30): web mock verisine denk demo verisi. Her kayıt servis katmanından geçer
// (kurallar, K-2 engelleri, denetim zinciri). Üretimde çalışmaz; boş veritabanı ister. WebAuthn taklidi yoktur: imza
// ve CEO onayı satırları sahte (geçersiz) assertion ile yazılır, `webauthn_credential` satırı iptalli ve örnek etiketlidir;
// bu yüzden `signatureValid` her zaman `false`; imza satırı `method='demo'` işaretlenir ve arayüz "örnek imza" gösterir.

export class DemoSeedError extends Error {
  constructor(
    readonly code: 'production' | 'not_empty',
    message: string,
  ) {
    super(message)
  }
}

export interface DemoSeedDeps {
  db: Db
  /** O bağlantının tek async örneği. */
  adb: AsyncDb
  config: Config
  clock: Clock
  logger: Logger
  spool?: AnchorSpool | undefined
}

export interface DemoSeedResult {
  projects: number
  issues: number
  questions: number
  decisions: number
  specs: number
  approvals: number
  auditEvents: number
  chain: { ok: boolean; count: number }
}

const DAY = 86_400_000
const DEMO_CRED = 'ZGVtby1vcm5layhpbXphKQ'
const FAKE_NONCE = 'demo-nonce-demo-nonce-demo'
const FAKE_ASSERTION = { id: DEMO_CRED, rawId: DEMO_CRED, type: 'public-key' as const, response: { clientDataJSON: 'AAAA', authenticatorData: 'AAAA', signature: 'AAAA' } }

const ROLES: Array<[string, string]> = [
  ['business-analyst', 'İş analisti'],
  ['software-architect', 'Yazılım mimarı'],
  ['qa-engineer', 'QA mühendisi'],
  ['appsec', 'Uygulama güvenliği'],
  ['react-engineer', 'React mühendisi'],
  ['devops-sre', 'DevOps / SRE'],
  ['delivery-manager', 'Teslimat yöneticisi'],
  ['spec-critic', 'Spec eleştirmeni'],
  ['architecture-board', 'Mimari kurul'],
  [AGENCY_GATE_AGENT_ID, 'Kapı ajanı'],
]

const SCOPES: Scope[] = [...WORKER_AGENT_SCOPES]

/** Async yazan çağrı yetkisini kendisi bildirir: tohum HTTP akışı dışında koşar (spec-0031 R-4). */
const asCli = <R>(fn: () => Promise<R>): Promise<R> => runInContext({ kind: 'system', name: 'cli' }, fn)

export async function runDemoSeed(d: DemoSeedDeps): Promise<DemoSeedResult> {
  if (d.config.env === 'production') throw new DemoSeedError('production', 'demo-seed üretim modunda çalışmaz (NODE_ENV=production).')
  const existing = ((await d.adb.get('SELECT COUNT(*) AS c FROM project')) as { c: number }).c
  if (existing > 0) throw new DemoSeedError('not_empty', `Veritabanı boş değil (${existing} proje); demo-seed yalnız boş veritabanına yazar.`)

  // Hikâye geçmişten bugüne akar: sahte saat 28 gün öncesinden başlar, yalnız ileri gider.
  const realNow = d.clock.now().getTime()
  let t = realNow - 28 * DAY
  const clock: Clock = { now: () => new Date(t) }
  const dclock: DomainClock = domainClock(clock)
  const at = (daysAgo: number, hour = 10): void => {
    const target = realNow - daysAgo * DAY + (hour - 12) * 3_600_000
    if (target > t) t = Math.min(target, realNow)
  }
  const tick = (min = 7): void => {
    t = Math.min(t + min * 60_000, realNow)
  }
  const day = (offset: number): string => new Date(realNow + offset * DAY).toISOString().slice(0, 10)

  const ids = ulidIdGen(() => t)
  const audit = new AuditService({ db: d.adb, clock: dclock, ids, logger: d.logger, ...(d.spool ? { spool: d.spool } : {}) })
  const notifications = new NotificationService(d.adb, dclock, ids)
  const s: Services = createServices({ db: d.db, adb: d.adb, config: d.config, clock: dclock, ids, logger: d.logger, audit, notifications })

  // Passkey taklidi: yalnız bu süreçte, yalnız bu servis örneğinde (üretimde bu dosya çalışmaz).
  ;(s.identity as unknown as { verifyBound: () => Promise<{ credentialId: string }> }).verifyBound = async () => ({ credentialId: DEMO_CRED })
  // Demo passkey satırı iptallidir; kimlik koşulu da aynı sahte doğrulayıcıyla karşılanır.
  ;(s.identity as unknown as { isKnownCredential: (id: string) => Promise<boolean> }).isKnownCredential = async (id) => id === DEMO_CRED
  await asCli(() => d.adb.tx(() => d.adb.run('INSERT INTO webauthn_credential (id, public_key, sign_count, label, created_at, revoked_at) VALUES (?, ?, 0, ?, ?, ?)', [DEMO_CRED, Buffer.alloc(32), 'demo-örnek-imza', new Date(t).toISOString(), new Date(t).toISOString()])))

  const ceo: Principal = { kind: 'ceo', sessionId: 'demo-seed', customerView: false }
  // Token kimlikleri gerçek biçimde (ULID) olmalı: yanıt sözleşmesi `gateTokens` için ULID ister; aynı ajan+sonek hep aynı kimlik.
  const demoTokens = new Map<string, string>()
  const demoToken = (key: string): string => demoTokens.get(key) ?? (demoTokens.set(key, ids.next('tk')), demoTokens.get(key)!)
  const agent = (agentId: string, tokenSuffix = '', scopes: readonly Scope[] = SCOPES): Principal => ({ kind: 'agent', agentId, tokenId: demoToken(`${agentId}${tokenSuffix}`), scopes: [...scopes], projects: '*', via: 'rest' })
  const ctx = (p: Principal): WriteCtx => ({ principal: p, requestId: null })
  const m = (r: { id: string; version: number }) => ({ id: r.id, rowVersion: r.version })
  const rctx = { requestId: null }

  await asCli(() => d.adb.tx(() => audit.appendAsync({ principal: { kind: 'system', job: 'demo-seed' }, via: 'cli', action: 'demoSeed', recordType: 'system', recordId: 'demo-seed', summary: 'Demo verisi yüklendi (örnek imzalar geçersizdir)', payload: { sample: true } })))
  tick()

  /* ---------------- ajanlar ---------------- */
  for (const [id, name] of ROLES) await asCli(() => s.agents.create({ id, displayName: name }, ceo, rctx))

  /* ---------------- projeler (4) ---------------- */
  interface PDef { code: string; title: string; repo: string; color: string; client: string; description: string; start: number; target: number; status: 'active' | 'paused'; tags: string[]; links: Array<{ label: string; url: string }>; customer: boolean }
  const PROJECTS: PDef[] = [
    { code: 'SRI', title: 'Atlas Stok', repo: '/srv/projects/atlas-stok', color: '#0C66E4', client: 'Sahra Lojistik A.Ş.', description: 'Sahadaki sevkiyat ve stok yönetim sistemi; müşteri portalı ve sertleştirme çalışması sürüyor.', start: -120, target: 75, status: 'active', tags: ['.NET', 'React', 'Lojistik'], links: [{ label: 'Canlı site', url: 'https://ims.sahra.example' }, { label: 'Hata takibi', url: 'https://tracker.sahra.example/sri' }], customer: true },
    { code: 'IAN', title: 'Güney Analiz', repo: '/srv/projects/guney-analiz', color: '#1F845A', client: 'Mavi Dalga Ajans', description: 'Instagram hesapları için analiz ve haftalık rapor üreten servis.', start: -90, target: 30, status: 'active', tags: ['Analitik', 'Rapor'], links: [{ label: 'Canlı site', url: 'https://guney-analiz.example' }], customer: true },
    { code: 'TWI', title: 'Kuzey Panel', repo: '/srv/projects/kuzey-panel', color: '#A54800', client: 'Mavi Dalga Ajans', description: 'X (Twitter) etkileşim analizi; API kotası ve maliyet önde gelen konu.', start: -60, target: 80, status: 'paused', tags: ['Analitik', 'API'], links: [{ label: 'API dokümanı', url: 'https://docs.x.example/api' }], customer: true },
    { code: 'TTB', title: 'TabTab', repo: '~/tabtab', color: '#206A83', client: 'Dahili', description: 'CEO kısaca ister, ajanlar işi açar: proje, soru, spec ve ajan yönetim arayüzü.', start: -30, target: 70, status: 'active', tags: ['Dahili', 'React', 'Prototip'], links: [{ label: 'Prototip', url: 'https://tabtab.home.arpa' }], customer: false },
  ]
  const proj: Record<string, { id: string; code: string; phaseId: string; labels: Record<string, string>; cycles: string[]; modules: string[]; states: Record<string, string> }> = {}
  at(28)
  for (const p of PROJECTS) {
    tick()
    const w = await asCli(() => s.projects.create(ctx(ceo), { code: p.code, title: p.title, description: p.description, startDate: day(p.start), targetDate: day(p.target), customerName: p.client === 'Dahili' ? '' : p.client, ...(p.customer ? { visibility: 'customer' as const } : {}) }))
    const v = w.value
    tick()
    const cur = (await asCli(() => s.projects.get(ceo, v.id))).row
    await asCli(() => s.projects.patch(ctx(ceo), v.id, { repo: p.repo, color: p.color, tags: p.tags, status: p.status }, m(cur)))
    for (const l of p.links) await asCli(() => s.projects.addLink(ctx(ceo), v.id, l))
    proj[p.code] = { id: v.id, code: p.code, phaseId: v.activePhaseId as string, labels: Object.fromEntries(v.labels.map((l: { id: string; name: string }) => [l.name, l.id])), cycles: [], modules: [], states: Object.fromEntries(v.states.map((x: { id: string; slug: string }) => [x.slug, x.id])) }
    const cyc = [['Cycle 1', -10, -4], ['Cycle 2', -3, 3], ['Cycle 3', 4, 10]] as const
    for (const [name, a, b] of cyc) proj[p.code]!.cycles.push((await asCli(() => s.projects.createWindow('cycle', ctx(ceo), { projectId: v.id, name, start: day(a), end: day(b), description: '' }))).value.id)
    for (const [name, a, b] of [['Stabilizasyon', -40, 14], ['Sonraki aşama', 15, 75]] as const) proj[p.code]!.modules.push((await asCli(() => s.projects.createWindow('module', ctx(ceo), { projectId: v.id, name, start: day(a), end: day(b), description: `${p.title} · ${name}` }))).value.id)
  }

  const P = (code: string) => proj[code]!

  /* ---------------- sorular, cevaplar, kararlar ---------------- */
  interface Opt { label: string; pros: string; cons: string }
  const o = (label: string, pros: string, cons: string): Opt => ({ label, pros, cons })
  interface QDef { code: string; by: string; title: string; body: string; options: Opt[]; rec?: number; answer?: { opt: number | null; custom?: string; comment: string }; decision?: 'proposed' | 'accepted'; customer?: boolean; ago: number }
  const QS: QDef[] = [
    { code: 'TTB', by: 'appsec', title: 'Token kasası nerede dursun?', body: 'Gizli değerlerin saklanacağı yer.', options: [o('İşletim sistemi anahtar zinciri', 'Hazır', 'Platforma bağlı'), o('Şifreli dosya', 'Taşınabilir', 'Anahtarı yönetmek gerekir')], rec: 0, answer: { opt: 0, comment: 'Anahtar zinciri.' }, ago: 25 },
    { code: 'TTB', by: 'business-analyst', title: 'Bildirim sesi açık mı gelsin?', body: 'Masaüstü bildirimlerinde ses varsayılanı.', options: [o('Kapalı, kullanıcı açar', 'Sessiz', 'Acil kaçabilir'), o('Yalnız acil olanlar sesli', 'Dengeli', 'Ayar gerekir')], rec: 1, answer: { opt: 1, comment: '' }, decision: 'accepted', ago: 20 },
    { code: 'SRI', by: 'appsec', title: 'Oturum süresi ne kadar olsun?', body: 'Sahada paylaşılan cihazlar var.', options: [o('8 saat', 'Vardiya boyu', 'Paylaşılan cihazda risk'), o('1 saat boşta kalınca', 'Güvenli', 'Sık giriş')], rec: 1, answer: { opt: 1, comment: '' }, decision: 'accepted', customer: true, ago: 17 },
    { code: 'IAN', by: 'appsec', title: 'Hesap silme 30 gün beklesin mi?', body: 'Yanlışlıkla silmeyi geri alabilmek için bekleme dönemi.', options: [o('30 gün bekle', 'Geri alınabilir', 'Veri daha uzun tutulur'), o('Hemen sil', 'KVKK için net', 'Geri dönüş yok')], rec: 0, answer: { opt: 0, comment: '30 gün tamam.' }, decision: 'accepted', ago: 14 },
    { code: 'IAN', by: 'business-analyst', title: 'Grafikler haftalık mı aylık mı?', body: 'Rapordaki ana grafik aralığı.', options: [o('Haftalık', 'Güncel', 'Gürültülü'), o('Aylık', 'Eğilim net', 'Geç görünür')], rec: 0, answer: { opt: null, custom: 'Varsayılan haftalık, kullanıcı aylığa geçebilsin.', comment: '' }, customer: true, ago: 13 },
    { code: 'TWI', by: 'software-architect', title: 'Kota dolunca veri çekme durup beklesin mi?', body: 'Kota aşımında davranış.', options: [o('Durup sıfırlanmayı bekle', 'Ek maliyet yok', 'Veri gecikir'), o('Ücretli kotayı otomatik aç', 'Kesinti yok', 'Beklenmedik maliyet')], rec: 0, answer: { opt: 0, comment: 'Para harcama.' }, decision: 'proposed', ago: 8 },
    { code: 'SRI', by: 'appsec', title: 'Başarısız girişte hesap kilitlensin mi?', body: 'Kaba kuvvet saldırılarına karşı kilitleme ile kullanıcı deneyimi arasında denge.', options: [o('5 denemede 15 dk kilit', 'Basit', 'Kullanıcıyı kilitleyebilir'), o('Artan bekleme süresi', 'Daha adil', 'Biraz karmaşık')], rec: 1, answer: { opt: 1, comment: 'Artan bekleme olsun.' }, customer: true, ago: 6 },
    { code: 'SRI', by: 'business-analyst', title: "spec-0003 kapsamı bölünsün mü?", body: "Acil sertleştirme spec'i hem ağ hem oturum konularını içeriyor.", options: [o("İki spec'e böl", 'Küçük, hızlı imza', 'İki imza turu'), o('Tek spec kalsın', 'Tek tur', 'Uzun inceleme')], rec: 0, answer: { opt: 0, comment: 'Bölelim; ağ konusu ayrı gitsin.' }, decision: 'accepted', ago: 4 },
  ]
  const OPEN: QDef[] = [
    { code: 'SRI', by: 'appsec', title: 'Ajanların Docker erişimi nasıl sınırlansın?', body: '## Bağlam\n\nAjan konteynerleri host Docker soketine erişirse konteynerden çıkış mümkün olur.\n\n## Öneri\n\nSokete doğrudan erişim yerine izin listeli bir proxy kullanmak.', options: [o('Socket proxy + izin listesi', 'Yalnız gerekli çağrılar açık', 'Ek servis, kurulum'), o('Rootless Docker', 'Host kökü korunur', 'Bazı özellikler çalışmaz'), o('Erişimi tamamen kaldır', 'En güvenli', 'Ajanlar imaj derleyemez')], rec: 0, ago: 0.9 },
    { code: 'SRI', by: 'business-analyst', title: 'Müşteri portalında giriş e-posta mı, telefon mu?', body: '## Bağlam\n\nMüşteri portalında giriş yöntemi seçilecek. Seçim KVKK kapsamında kişisel veri saklamayı etkiler.', options: [o('E-posta + tek kullanımlık kod', 'Kurulumu kolay, ücret yok', 'E-posta ele geçirilirse risk'), o('Telefon + SMS', 'Müşteriler alışkın', 'Ücretli, telefon verisi saklanır')], rec: 0, customer: true, ago: 0.7 },
    { code: 'SRI', by: 'qa-engineer', title: 'Yedekleme hedefi yerel disk mi, NAS mı?', body: 'Yedekleme betiği doğrulanırken hedefin tek bir yerel disk olduğu görüldü. Disk arızasında hem veri hem yedek gider.', options: [o('NAS', 'Ayrı cihaz, otomatik', 'Donanım maliyeti'), o('Yerel disk + haftalık harici kopya', 'Ek maliyet yok', 'Elle adım'), o('Bulut nesne deposu', 'Ayrı konum, büyür', 'Aylık ücret')], rec: 0, ago: 0.4 },
    { code: 'SRI', by: 'business-analyst', title: 'Yedekler kaç gün saklansın?', body: 'Saklama süresi depolama maliyetini ve geri dönüş penceresini belirler.', options: [o('14 gün', 'Düşük maliyet', 'Geç fark edilen hata kurtarılamaz'), o('30 gün', 'Dengeli', 'Orta maliyet'), o('90 gün', 'Geniş pencere', 'Depolama üç katı')], rec: 1, ago: 0.2 },
    { code: 'TWI', by: 'software-architect', title: 'API kotası aşılınca ne olsun?', body: 'Kota aşımında kullanıcıya ne gösterilecek ve istekler nasıl kuyruğa alınacak?', options: [o('Kuyruğa al, kullanıcıya gecikme göster', 'Veri kaybı yok', 'Panolar eski görünür'), o('İsteği reddet, hata göster', 'Basit', 'Kullanıcı tekrar dener')], rec: 0, ago: 0.15 },
    { code: 'TTB', by: 'react-engineer', title: 'Prototipte kayıtlı görünümler kalıcı olsun mu?', body: 'Mock aşamasında kayıtlı görünümler tarayıcıda tutulabilir ya da yalnız oturumda kalır.', options: [o('localStorage', 'Demoda kalıcı', 'Backend gelince taşınmalı'), o('Yalnız oturum', 'Basit', 'Yenileyince kaybolur')], rec: 0, ago: 0.12 },
    { code: 'TTB', by: 'appsec', title: 'Spec imzası hangi yöntemle atılsın?', body: 'İmza bir onay düğmesinden fazlası olmalı: kim, ne zaman, hangi sürüm.', options: [o('Passkey (WebAuthn)', 'Güçlü kimlik, parolasız', 'Cihaz bağımlı'), o('Parola + onay', 'Her yerde çalışır', 'Zayıf kanıt')], rec: 0, ago: 0.1 },
  ]
  const decisionIds: Record<string, string> = {}
  const accepted: Array<{ qi: number; decisionId: string; q: QDef }> = []
  const askQuestion = async (q: QDef): Promise<{ id: string; key: string; row: { id: string; version: number } }> => {
    const w = await asCli(() => s.questions.create(ctx(agent(q.by)), { projectId: P(q.code).id, title: q.title, body: q.body, options: q.options, ...(q.rec !== undefined ? { recommendation: String(q.rec) } : {}) } as never))
    return { ...w.value.body, row: w.value.row }
  }
  for (const [qi, q] of QS.entries()) {
    at(q.ago, 11)
    const created = await askQuestion(q)
    if (q.customer) await asCli(() => s.misc.setVisibility(ctx(ceo), 'questions', created.id, 'customer', m(created.row)))
    tick(40)
    const detail = (await asCli(() => s.questions.get(ceo, created.id))).body
    let cur = (await asCli(() => s.questions.get(ceo, created.id))).row
    const a = q.answer!
    const optionId = a.opt === null ? undefined : (detail.options as Array<{ id: string }>)[a.opt]!.id
    cur = (await asCli(() => s.questions.answer(ctx(ceo), created.id, { ...(optionId ? { optionId } : {}), ...(a.custom ? { custom: a.custom } : {}), comment: a.comment }, m(cur)))).value.row
    if (!q.decision) continue
    tick(20)
    const dec = (await asCli(() => s.questions.toDecision(ctx(ceo), created.id, m(cur)))).value
    decisionIds[`${qi}`] = dec.row.id
    if (q.decision === 'accepted') {
      tick(15)
      const chosen = (dec.body.options as Array<{ id: string }>)[a.opt ?? 0]!.id
      await asCli(() => s.decisions.accept(ctx(ceo), dec.row.id, { optionId: chosen, nonce: FAKE_NONCE, assertion: FAKE_ASSERTION }, m(dec.row)))
      accepted.push({ qi, decisionId: dec.row.id, q })
    }
  }

  /* ---------------- spec'ler ---------------- */
  const B = {
    ian1: '## Amaç\n\nHaftalık rapor şablonunu sabitlemek.\n\n## Kabul ölçütleri\n\n1. AS-1: Rapor PDF ve e-posta olarak üretilir.\n2. AS-2: Şablon marka rengini kullanır.',
    tt2: "## Amaç\n\nEkranları mock veriyle tasarlayıp CEO ile doğrulamak.\n\n## Kabul ölçütleri\n\n1. AS-1: Tasarım token'ları birebir uygulanır.\n2. AS-2: Ortak bileşenler erişilebilir ve belgelidir.\n3. AS-3: Kabuk her ekranda aynıdır.",
    sr3: '## Amaç\n\nGiriş ve oturum yönetimini sertleştirmek.\n\n## Kapsam\n\n- Boşta 1 saatte oturum sonu (ADR-3)\n- Artan bekleme süreli giriş sınırı\n- Hata durumlarının arayüzde anlaşılır gösterimi\n\n## Kabul ölçütleri\n\n1. AS-7: Giriş ekranı sunucu hatalarını anlaşılır iletiyle gösterir.\n2. AS-8: 5 başarısız denemeden sonra bekleme süresi artar.\n3. AS-9: Oturum 60 dk boşta kalınca kapanır.',
    sr4: '## Amaç\n\nAjan konteynerlerinin hostu ve ağı etkileyememesi.\n\n## Kapsam\n\n- Docker soketi yerine izin listeli proxy\n- Salt okunur kök dosya sistemi\n- Çıkış ağı kuralları: yalnız izinli alan adları\n- Gizli değerler ortam dışı depoda\n\n## Kabul ölçütleri\n\n1. AS-1: Ajan konteyneri `docker.sock` göremez.\n2. AS-2: Kök dosya sistemi salt okunur.\n3. AS-3: İzin listesi dışı çıkış engellenir ve günlüğe yazılır.\n4. AS-5: Gizli değerler imajda ve ortam değişkeninde bulunmaz.\n\n## Riskler\n\nProxy hizmeti tek hata noktası olur; yeniden başlatma politikası zorunlu.',
    sr5: '## Amaç\n\nMüşterilerin portala güvenli ve kolay giriş yapması.\n\n## Kapsam\n\n- Giriş yöntemi: açık soruya bağlı\n- Oturum kuralları spec-0003 ile aynı\n\n## Kabul ölçütleri\n\n1. AS-1: Müşteri 3 adımda giriş yapar.\n2. AS-2: Hatalı kodda anlaşılır ileti.',
  }
  // Spec'ler kabul edilmiş kararlardan doğar (K-18). `from` = QS dizini (kabul edilmiş karar).
  const decOf = (qi: number): string => accepted.find((x) => x.qi === qi)!.decisionId
  const makeSpec = async (qi: number, title: string, body: string, lane: 1 | 2 | 3, daysAgo: number) => {
    at(daysAgo, 10)
    const w = await asCli(() => s.specs.createFromDecision(ctx(ceo), decOf(qi), { title, body, lane }))
    return w.value.row
  }
  const gates = async (specId: string, names: GateName[], failFirst?: GateName) => {
    for (const g of names) {
      tick(25)
      const row = await asCli(() => s.specs.get(ceo, specId))
      const failed = g === failFirst
      await asCli(() => s.specs.passGate(ctx(agent(AGENCY_GATE_AGENT_ID, `-${g}`, AGENCY_GATE_SCOPES)), row.row.id, row.row.current_version, g, { reportSha256: sha256Hex(`${specId}:${g}`), ...(failed ? { status: 'failed', findings: [{ severity: 'medium', text: 'Giriş yöntemi cevaplanmadan kabul ölçütleri tamamlanamaz.' }] } : { status: 'passed' }) }))
    }
  }
  const signSpec = async (specId: string) => {
    tick(30)
    const g = await asCli(() => s.specs.get(ceo, specId))
    await asCli(() => s.specs.sign(ctx(ceo), specId, m(g.row), { versionN: g.row.current_version, bodyHash: g.body.bodyHash, nonce: FAKE_NONCE, assertion: FAKE_ASSERTION } as never, undefined, { method: 'demo' }))
  }
  const submit = async (specId: string) => {
    tick(10)
    const g = await asCli(() => s.specs.get(ceo, specId))
    await asCli(() => s.specs.submit(ctx(ceo), specId, m(g.row)))
  }

  // spec-0001 (IAN, lane 1, imzalı), spec-0002 (TTB, lane 2, imzalı), spec-0003 (SRI, lane 2, imzalı)
  const s1 = await makeSpec(3, 'Haftalık rapor şablonu', B.ian1, 1, 13)
  await submit(s1.id)
  await signSpec(s1.id)
  const s2 = await makeSpec(1, 'TabTab ön yüz prototipi', B.tt2, 2, 12)
  await submit(s2.id)
  await gates(s2.id, ['spec-critic', 'appsec'])
  await signSpec(s2.id)
  const s3 = await makeSpec(2, 'Acil sertleştirme: oturum ve giriş', B.sr3, 2, 5)
  await submit(s3.id)
  await gates(s3.id, ['spec-critic', 'appsec'])
  await signSpec(s3.id)
  // spec-0004 (SRI, lane 3): tüm kapılar geçti, imzanızı bekliyor.
  const s4 = await makeSpec(7, 'Ajan sınırı: Docker ve ağ erişimi', B.sr4, 3, 3)
  await submit(s4.id)
  await gates(s4.id, ['spec-critic', 'appsec', 'architecture-board'])
  // spec-0005 (SRI, lane 2, inceleme): spec-critic açık bulgu bıraktı.
  const s5 = await makeSpec(2, 'Müşteri portalı girişi', B.sr5, 2, 1)
  await submit(s5.id)
  await gates(s5.id, ['spec-critic'], 'spec-critic')
  await asCli(async () => s.misc.setVisibility(ctx(ceo), 'specs', s3.id, 'customer', m((await s.specs.get(ceo, s3.id)).row)))
  await asCli(async () => s.misc.setVisibility(ctx(ceo), 'specs', s5.id, 'customer', m((await s.specs.get(ceo, s5.id)).row)))

  /* ---------------- işler ---------------- */
  type St = 'backlog' | 'todo' | 'doing' | 'review' | 'done' | 'blocked' | 'canceled'
  interface IDef { p: string; title: string; status: St; priority: 'low' | 'medium' | 'high' | 'urgent'; assignee?: string; labels?: string[]; cycle?: 0 | 1 | 2 | 3; due?: number; estimate?: number; spec?: string; customer?: boolean; body?: string }
  const I: IDef[] = [
    // SRI
    { p: 'SRI', title: 'Boşta kalınca oturumu kapat', status: 'done', priority: 'high', assignee: 'react-engineer', labels: ['Güvenlik'], cycle: 1, due: -6, estimate: 5, spec: s3.key, customer: true },
    { p: 'SRI', title: 'Artan bekleme süreli giriş sınırı', status: 'review', priority: 'high', assignee: 'react-engineer', labels: ['Güvenlik'], cycle: 2, due: 1, estimate: 8, spec: s3.key, customer: true },
    { p: 'SRI', title: 'Giriş ekranı hata durumları', status: 'doing', priority: 'urgent', assignee: 'react-engineer', labels: ['Hata'], cycle: 2, due: 2, estimate: 6, spec: s3.key, customer: true },
    { p: 'SRI', title: 'kabul ölçütleri testleri', status: 'doing', priority: 'medium', assignee: 'qa-engineer', labels: ['Belge'], cycle: 2, due: 3, estimate: 4, spec: s3.key },
    { p: 'SRI', title: 'Docker soketi yerine izin listeli proxy', status: 'todo', priority: 'urgent', assignee: 'devops-sre', labels: ['Güvenlik', 'Operasyon'], cycle: 3, due: 8, estimate: 13, spec: s4.key },
    { p: 'SRI', title: 'Kök dosya sistemini salt okunur yap', status: 'todo', priority: 'high', assignee: 'devops-sre', labels: ['Güvenlik'], cycle: 3, due: 9, estimate: 5, spec: s4.key },
    { p: 'SRI', title: 'Çıkış ağı izin listesi ve günlükleme', status: 'todo', priority: 'high', assignee: 'devops-sre', labels: ['Güvenlik', 'Operasyon'], cycle: 3, due: 10, estimate: 8, spec: s4.key },
    { p: 'SRI', title: 'Portal giriş akışı: e-posta kodu', status: 'todo', priority: 'medium', assignee: 'react-engineer', labels: ['Özellik'], spec: s5.key, estimate: 8, customer: true },
    { p: 'SRI', title: 'Yedekleme betiğini doğrula', status: 'doing', priority: 'medium', assignee: 'devops-sre', labels: ['Operasyon'], cycle: 2, due: 3, estimate: 3 },
    { p: 'SRI', title: 'Sevkiyat listesi sayfalama hatası', status: 'backlog', priority: 'low', labels: ['Hata'], estimate: 2 },
    { p: 'SRI', title: 'Eski rapor ekranını kaldır', status: 'canceled', priority: 'low', labels: ['Teknik borç'] },
    { p: 'SRI', title: 'Stok sayım ekranı tasarımı', status: 'backlog', priority: 'medium', labels: ['Tasarım'], estimate: 5 },
    // IAN
    { p: 'IAN', title: 'Haftalık rapor PDF çıktısı', status: 'done', priority: 'high', assignee: 'react-engineer', labels: ['Özellik'], cycle: 1, due: -5, estimate: 5, spec: s1.key, customer: true },
    { p: 'IAN', title: 'Rapor şablonunda marka rengi', status: 'review', priority: 'medium', assignee: 'react-engineer', labels: ['Tasarım'], cycle: 2, due: 2, estimate: 3, spec: s1.key, customer: true },
    { p: 'IAN', title: 'Hesap silme için 30 gün bekleme işi', status: 'todo', priority: 'high', assignee: 'software-architect', labels: ['Özellik', 'Güvenlik'], cycle: 3, due: 7, estimate: 8 },
    { p: 'IAN', title: 'Haftalık/aylık grafik anahtarı', status: 'doing', priority: 'medium', assignee: 'react-engineer', labels: ['Özellik'], cycle: 2, due: 3, estimate: 5, customer: true },
    { p: 'IAN', title: 'Rapor e-postası gönderim hatalarını günle', status: 'backlog', priority: 'low', labels: ['Operasyon'] },
    // TWI
    { p: 'TWI', title: 'Kota sayacı ve yeniden deneme', status: 'doing', priority: 'high', assignee: 'software-architect', labels: ['Özellik'], cycle: 2, due: 3, estimate: 8 },
    { p: 'TWI', title: 'Kota dolunca bekleme kuyruğu', status: 'todo', priority: 'medium', assignee: 'software-architect', labels: ['Özellik'], cycle: 3, due: 9, estimate: 8 },
    { p: 'TWI', title: 'Etkileşim panosu iskeleti', status: 'backlog', priority: 'low', labels: ['Tasarım'] },
    // TTB
    { p: 'TTB', title: 'Temel bileşenler ve kabuk', status: 'done', priority: 'high', assignee: 'react-engineer', labels: ['Özellik'], cycle: 1, due: -4, estimate: 8, spec: s2.key },
    { p: 'TTB', title: 'Ekran geçişleri ve boş durumlar', status: 'doing', priority: 'high', assignee: 'react-engineer', labels: ['Tasarım'], cycle: 2, due: 3, estimate: 8, spec: s2.key },
    { p: 'TTB', title: 'Erişilebilirlik denetimi', status: 'review', priority: 'medium', assignee: 'qa-engineer', labels: ['Tasarım'], cycle: 2, due: 2, estimate: 3, spec: s2.key },
    { p: 'TTB', title: 'Backend fazı için ADR taslağı', status: 'todo', priority: 'medium', assignee: 'software-architect', labels: ['Belge'], cycle: 3, due: 8, estimate: 3 },
    { p: 'TTB', title: 'Prototip dağıtım betiği', status: 'backlog', priority: 'low', labels: ['Operasyon'] },
  ]
  const issueByTitle: Record<string, { id: string; version: number; key: string }> = {}
  at(4, 9)
  for (const i of I) {
    tick(11)
    const pr = P(i.p)
    const w = await asCli(() => s.issues.create(ctx(agent(i.assignee ?? 'business-analyst')), {
      projectId: pr.id,
      title: i.title,
      status: i.status,
      priority: i.priority,
      ...(i.assignee ? { assignee: i.assignee } : {}),
      ...(i.labels ? { labels: i.labels.map((n) => pr.labels[n]).filter((x): x is string => !!x) } : {}),
      ...(i.cycle ? { cycleId: pr.cycles[i.cycle - 1]! } : {}),
      ...(i.due !== undefined ? { due: day(i.due) } : {}),
      ...(i.estimate ? { estimate: i.estimate } : {}),
      ...(i.spec ? { specRef: i.spec } : {}),
    } as never))
    issueByTitle[i.title] = { id: w.value.row.id, version: w.value.row.version, key: w.value.row.key }
    if (i.customer) await asCli(() => s.misc.setVisibility(ctx(ceo), 'issues', w.value.row.id, 'customer', m(w.value.row)))
  }
  const iss = (t: string) => issueByTitle[t]!
  // ilişkiler ve yorumlar
  await asCli(() => s.issues.addRelation(ctx(ceo), iss('Docker soketi yerine izin listeli proxy').id, { type: 'blocks', targetId: iss('Kök dosya sistemini salt okunur yap').id } as never))
  await asCli(() => s.issues.addRelation(ctx(ceo), iss('Giriş ekranı hata durumları').id, { type: 'relates', targetId: iss('Artan bekleme süreli giriş sınırı').id } as never))
  tick(30)
  await asCli(() => s.issues.addComment(ctx(agent('react-engineer')), iss('Giriş ekranı hata durumları').id, { text: 'Sunucu hata kodları iletiye eşlenecek; 429 için kalan süre gösterilecek.' }))
  await asCli(() => s.issues.addComment(ctx(agent('qa-engineer')), iss('Artan bekleme süreli giriş sınırı').id, { text: 'AS-8 için sınır değerleri test planına eklendi.' }))
  await asCli(() => s.issues.addComment(ctx(ceo), iss('Docker soketi yerine izin listeli proxy').id, { text: 'Spec imzalanır imzalanmaz başlayın.' }))
  await asCli(() => s.comments.add(ctx(agent('appsec')), 'spec', s4.id, { text: 'Tüm bulgular kapandı, imzaya hazır.' }))

  /* ---------------- açık sorular (CEO kutusu) ---------------- */
  for (const q of OPEN) {
    at(q.ago, 14)
    tick(3)
    const created = await askQuestion(q)
    if (q.customer) await asCli(() => s.misc.setVisibility(ctx(ceo), 'questions', created.id, 'customer', m(created.row)))
  }
  const proxyQuestion = (await asCli(() => s.questions.list(ceo, { limit: 200 }))).items.find((x) => x.title.startsWith('Ajanların Docker'))!
  await asCli(() => s.comments.add(ctx(agent('software-architect')), 'question', proxyQuestion.id, { text: 'Proxy seçeneği ADR-0008 ile uyumlu.' }))

  /* ---------------- onaylar ve beklenenler ---------------- */
  at(0.3, 15)
  await asCli(() => s.approvals.createAsync(ctx(agent('devops-sre')), { projectId: P('SRI').id, type: 'push', action: "devops-sre, Docker proxy yapılandırmasını main'e itecek", impact: 'Canlı yapılandırma bir sonraki dağıtımda değişir.', reversible: true, evidence: ['CI geçti: 42/42 test', 'Fark: 6 dosya, +184 -39'] } as never))
  tick(5)
  await asCli(() => s.approvals.createAsync(ctx(agent('devops-sre')), { projectId: P('IAN').id, type: 'silme', action: '2025 öncesi 1.240 rapor kaydı kalıcı silinecek', impact: 'Geri alınamaz; yedek 30 gün tutulur.', reversible: false, evidence: ['Saklama süresi dolmuş', 'Yedek doğrulandı'] } as never))
  at(2, 16)
  const dep = await asCli(() => s.approvals.createAsync(ctx(agent('devops-sre')), { projectId: P('TTB').id, type: 'deploy', action: 'Prototipi iç ağdaki test sunucusuna yükle', impact: 'Yalnız iç ağ; geri alınabilir.', reversible: true, evidence: ['Derleme geçti'] } as never))
  tick(30)
  await asCli(() => s.approvals.decide(ctx(ceo), dep.value.row.id, { decision: 'approved', note: 'Yayınla.', nonce: FAKE_NONCE, assertion: FAKE_ASSERTION } as never, m(dep.value.row)))
  at(0.1, 16)
  await asCli(() => s.misc.createExpectation(ctx(agent('delivery-manager')), { projectId: P('SRI').id, title: 'spec-0004 imzanız bekleniyor', description: 'Docker ve ağ erişimi spec’i tüm kapıları geçti.', how: 'Onaylar ekranından imzalayın.' } as never))
  await asCli(() => s.misc.createExpectation(ctx(agent('business-analyst')), { projectId: P('SRI').id, title: 'Portal giriş yöntemini seçin', description: 'S-n sorusu cevap bekliyor; spec-0005 buna bağlı.' } as never))

  // Topoloji: TabTab'ın kendi sistem haritası (Mimari ekranında "TabTab topolojisi").
  at(0.05, 17)
  await asCli(() => s.docs.createDiagram(ctx(ceo), { projectId: P('TTB').id, title: 'TabTab topolojisi', body: tabtabTopology(), summary: 'Şablon: TabTab topolojisi' }))

  const count = async (sql: string): Promise<number> => ((await d.adb.get(sql)) as { c: number }).c
  const chain = verifyChain(d.db)
  await asCli(() => audit.flushAnchorsAsync())
  return {
    projects: await count('SELECT COUNT(*) c FROM project'),
    issues: await count('SELECT COUNT(*) c FROM issue'),
    questions: await count('SELECT COUNT(*) c FROM question'),
    decisions: await count('SELECT COUNT(*) c FROM decision'),
    specs: await count('SELECT COUNT(*) c FROM spec'),
    approvals: await count('SELECT COUNT(*) c FROM approval'),
    auditEvents: await count('SELECT COUNT(*) c FROM audit_event'),
    chain: { ok: chain.ok, count: chain.ok ? chain.count : chain.count },
  }
}

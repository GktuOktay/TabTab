import type { Approval, Spec, SpecFinding } from '@tabtab/domain'
import { hashBody } from '../hash'
import { ago, base } from './util'

const finding = (id: string, gate: SpecFinding['gate'], severity: SpecFinding['severity'], text: string, open: boolean): SpecFinding => ({ id, gate, severity, text, open })

/** spec-0003'ün imza anındaki metni (güncel metinde oturum süresi 60 dk'ya çekilmiş: "imzadan sonra değişen paragraf" gösterimi). */
const SPEC3_SIGNED = '## Amaç\n\nGiriş ve oturum yönetimini sertleştirmek.\n\n## Kapsam\n\n- Boşta 1 saatte oturum sonu (ADR-3)\n- Artan bekleme süreli giriş sınırı (S-11)\n- Hata durumlarının arayüzde anlaşılır gösterimi\n\n## Kabul ölçütleri\n\n1. AS-7: Giriş ekranı sunucu hatalarını anlaşılır iletiyle gösterir.\n2. AS-8: 5 başarısız denemeden sonra bekleme süresi artar.\n3. AS-9: Oturum 90 dk boşta kalınca kapanır.'
const SPEC2_BODY = '## Amaç\n\nEkranları mock veriyle tasarlayıp CEO ile doğrulamak.\n\n## Kabul ölçütleri\n\n1. AS-1: Tasarım token\'ları birebir uygulanır.\n2. AS-2: Ortak bileşenler erişilebilir ve belgelidir.\n3. AS-3: Kabuk her ekranda aynıdır.'

export const specs: Spec[] = [
  {
    ...base({ id: 'spec-0003', key: 'spec-0003', title: 'Acil sertleştirme: oturum ve giriş', projectId: 'sr', phaseId: 'sr-f1', visibility: 'customer', created: 60 * 24 * 10, updated: 60 * 24 * 2, from: ['adr-3', 's-10', 's-11'], to: ['sri-46', 'sri-48', 'sri-51'] }),
    status: 'signed',
    version: '1.0',
    lane: 2,
    gates: [{ name: 'spec-critic', status: 'passed' }, { name: 'appsec', status: 'passed' }, { name: 'architecture-board', status: 'na' }],
    findings: [finding('f1', 'spec-critic', 'low', 'AS-6 ölçütü sayısal değil.', false), finding('f2', 'appsec', 'medium', 'Oturum yenileme uç noktası hız sınırı istiyor.', false)],
    signature: { by: 'ceo', at: ago(60 * 24 * 2), version: '1.0', method: 'passkey', bodyHash: hashBody(SPEC3_SIGNED), body: SPEC3_SIGNED },
    signatureHistory: [],
    body: '## Amaç\n\nGiriş ve oturum yönetimini sertleştirmek.\n\n## Kapsam\n\n- Boşta 1 saatte oturum sonu (ADR-3)\n- Artan bekleme süreli giriş sınırı (S-11)\n- Hata durumlarının arayüzde anlaşılır gösterimi\n\n## Kabul ölçütleri\n\n1. AS-7: Giriş ekranı sunucu hatalarını anlaşılır iletiyle gösterir.\n2. AS-8: 5 başarısız denemeden sonra bekleme süresi artar.\n3. AS-9: Oturum 60 dk boşta kalınca kapanır.',
    versions: [{ version: '1.0', at: ago(60 * 24 * 2), summary: 'İmzalandı' }, { version: '0.9', at: ago(60 * 24 * 4), summary: 'Kapılar geçti' }],
    comments: [],
  },
  {
    ...base({ id: 'spec-0004', key: 'spec-0004', title: 'Ajan sınırı: Docker ve ağ erişimi', projectId: 'sr', phaseId: 'sr-f1', created: 60 * 24 * 3, updated: 55, from: ['s-12', 's-14', 'adr-4'], to: ['sri-43', 'sri-44', 'sri-45'] }),
    status: 'awaiting_signature',
    version: '1.2',
    lane: 3,
    gates: [{ name: 'spec-critic', status: 'passed' }, { name: 'appsec', status: 'passed' }, { name: 'architecture-board', status: 'passed' }],
    findings: [finding('f3', 'appsec', 'high', 'Docker soketi doğrudan bağlı; izin listeli proxy şart.', false), finding('f4', 'architecture-board', 'low', 'Proxy servisi için ADR kaydı gerekli.', false)],
    signature: null,
    signatureHistory: [],
    body: '## Amaç\n\nAjan konteynerlerinin hostu ve ağı etkileyememesi.\n\n## Kapsam\n\n- Docker soketi yerine izin listeli proxy (S-14)\n- Salt okunur kök dosya sistemi\n- Çıkış ağı kuralları: yalnız izinli alan adları\n- Gizli değerler ortam dışı depoda\n\n## Kabul ölçütleri\n\n1. AS-1: Ajan konteyneri `docker.sock` göremez.\n2. AS-2: Kök dosya sistemi salt okunur.\n3. AS-3: İzin listesi dışı çıkış engellenir ve günlüğe yazılır.\n4. AS-5: Gizli değerler imajda ve ortam değişkeninde bulunmaz.\n\n## Riskler\n\nProxy hizmeti tek hata noktası olur; yeniden başlatma politikası zorunlu.',
    versions: [{ version: '1.2', at: ago(55), summary: 'Appsec bulgusu işlendi' }, { version: '1.1', at: ago(60 * 24), summary: 'Kapsam daraltıldı' }, { version: '1.0', at: ago(60 * 24 * 3), summary: 'İlk sürüm' }],
    comments: [{ id: 'c1', author: 'appsec', text: 'Tüm bulgular kapandı, imzaya hazır.', at: ago(50) }],
  },
  {
    ...base({ id: 'spec-0005', key: 'spec-0005', title: 'Müşteri portalı girişi', projectId: 'sr', phaseId: 'sr-f2', visibility: 'customer', created: 60 * 24, updated: 18, from: ['s-15'], to: ['sri-60'] }),
    status: 'review',
    version: '0.3',
    lane: 2,
    gates: [{ name: 'spec-critic', status: 'pending' }, { name: 'appsec', status: 'pending' }, { name: 'architecture-board', status: 'na' }],
    findings: [finding('f5', 'spec-critic', 'medium', 'Giriş yöntemi (S-15) cevaplanmadan kabul ölçütleri tamamlanamaz.', true)],
    signature: null,
    signatureHistory: [],
    body: '## Amaç\n\nMüşterilerin portala güvenli ve kolay giriş yapması.\n\n## Kapsam\n\n- Giriş yöntemi: S-15 cevabına bağlı\n- Oturum kuralları spec-0003 ile aynı\n\n## Kabul ölçütleri\n\n1. AS-1: Müşteri 3 adımda giriş yapar.\n2. AS-2: Hatalı kodda anlaşılır ileti.',
    versions: [{ version: '0.3', at: ago(18), summary: 'Giriş seçenekleri eklendi' }, { version: '0.2', at: ago(60 * 20), summary: 'Taslak' }],
    comments: [],
  },
  {
    ...base({ id: 'spec-0002', key: 'spec-0002', title: 'TabTab ön yüz prototipi', projectId: 'tt', phaseId: 'tt-f1', created: 60 * 24 * 2, updated: 60 * 24, from: [], to: ['ttb-1', 'ttb-2', 'ttb-3'] }),
    status: 'signed',
    version: '1.0',
    lane: 2,
    gates: [{ name: 'spec-critic', status: 'passed' }, { name: 'appsec', status: 'na' }, { name: 'architecture-board', status: 'passed' }],
    findings: [],
    signature: { by: 'ceo', at: ago(60 * 24), version: '1.0', method: 'passkey', bodyHash: hashBody(SPEC2_BODY), body: SPEC2_BODY },
    signatureHistory: [],
    body: SPEC2_BODY,
    versions: [{ version: '1.0', at: ago(60 * 24), summary: 'İmzalandı' }],
    comments: [],
  },
]

const A = (n: number, projectId: string, title: string, type: Approval['type'], action: string, impact: string, reversible: boolean, evidence: string[], by: string, created: number, specId: string | null, status: Approval['status'] = 'pending', note = ''): Approval => ({
  ...base({ id: `ap-${n}`, key: `ONY-${n}`, title, projectId, phaseId: projectId === 'sr' ? 'sr-f1' : null, created, from: specId ? [specId] : [] }),
  status,
  type,
  action,
  impact,
  reversible,
  evidence,
  requestedBy: by,
  specId,
  decision: status === 'pending' ? null : { by: 'ceo', at: ago(created - 5), note },
})

export const approvals: Approval[] = [
  A(5, 'sr', 'spec-0004 v1.2 imzanızı bekliyor', 'imza', 'spec-0004 v1.2 sürümünü imzala', '6 görev Yapılacak durumuna geçer; ajanlar işe başlar.', true, ['3/3 kapı geçti', 'Açık bulgu: 0'], 'delivery-manager', 15, 'spec-0004'),
  A(4, 'sr', 'main dalına push: Docker proxy yapılandırması', 'push', 'devops-sre, SRI-43 dalını main\'e itecek', 'Canlı yapılandırma bir sonraki dağıtımda değişir.', true, ['CI geçti: 42/42 test', 'Fark: 6 dosya, +184 −39'], 'devops-sre', 60 * 3, null),
  A(3, 'ia', 'Eski rapor arşivinin silinmesi', 'silme', '2025 öncesi 1.240 rapor kaydı kalıcı silinecek', 'Geri alınamaz; yedek 30 gün tutulur.', false, ['Saklama süresi dolmuş', 'Yedek doğrulandı'], 'devops-sre', 60 * 24, null),
  A(2, 'tt', 'Prototip sürümü v0.1.0 yayını', 'deploy', 'Prototipi iç ağdaki test sunucusuna yükle', 'Yalnız iç ağ; geri alınabilir.', true, ['Derleme geçti', 'Kullanıcı testi bekliyor'], 'devops-sre', 60 * 30, null, 'approved', 'Yayınla.'),
  A(1, 'sr', 'spec-0003 v1.0 imzası', 'imza', 'spec-0003 v1.0 sürümünü imzala', 'Oturum ve giriş görevleri başlar.', true, ['2/2 kapı geçti'], 'delivery-manager', 60 * 24 * 2 + 20, 'spec-0003', 'approved', ''),
]

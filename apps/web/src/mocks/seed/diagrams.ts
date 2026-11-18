/** Diyagram tohumu: düğüm/kenar JSON'u, iğneli sorular ve ajan önerileri (ana store'a yüklenir). */
import type { Diagram, DiagramEdge, DiagramNode, DiagramNodeKind, DiagramNodeStatus, DiagramPin, DiagramProposal, DiagramStep } from '@tabtab/domain'
import { ago } from './util'

interface Raw {
  id: string
  projectId: string
  title: string
  visibility: Diagram['visibility']
  nodes: DiagramNode[]
  edges: DiagramEdge[]
  mermaid: string
  steps: DiagramStep[]
  pins: Array<{ nodeId: string; questionId: string }>
  suggestion: { summary: string; addNodes: DiagramNode[]; addEdges: DiagramEdge[]; removeNodes: string[]; removeEdges: string[] } | null
}

const n = (id: string, label: string, kind: DiagramNodeKind, status: DiagramNodeStatus | null, x: number, y: number, issueKey?: string): DiagramNode => ({ id, label, kind, status, x, y, ...(issueKey ? { issueKey } : {}) })
const e = (source: string, target: string, label?: string): DiagramEdge => ({ id: `${source}-${target}`, source, target, ...(label ? { label } : {}) })

const RAW: Raw[] = [
  {
    id: 'sr-giris',
    projectId: 'sr',
    title: 'Giriş akışı',
    visibility: 'customer',
    nodes: [
      n('form', 'Giriş formu', 'süreç', 'done', 0, 60, 'SRI-60'),
      n('dogrula', 'Bilgiler geçerli mi?', 'karar', 'doing', 240, 60, 'SRI-48'),
      n('oturum', 'Oturum aç', 'süreç', 'todo', 480, 0, 'SRI-46'),
      n('hata', 'Hata iletisi', 'süreç', 'blocked', 480, 130, 'SRI-51'),
      n('kilit', 'Hesap kilidi', 'süreç', 'todo', 720, 130, 'SRI-71'),
    ],
    edges: [e('form', 'dogrula'), e('dogrula', 'oturum', 'evet'), e('dogrula', 'hata', 'hayır'), e('hata', 'kilit', '5. deneme')],
    mermaid: 'flowchart LR\n  form[Giriş formu] --> dogrula{Bilgiler geçerli mi?}\n  dogrula -- evet --> oturum[Oturum aç]\n  dogrula -- hayır --> hata[Hata iletisi]\n  hata -- 5. deneme --> kilit[Hesap kilidi]',
    steps: [
      { nodes: ['form'], edges: [], text: 'Kullanıcı e-posta ve kodunu giriş formuna yazar.' },
      { nodes: ['form', 'dogrula'], edges: ['form-dogrula'], text: 'Form sunucuya gider; bilgiler geçerli mi diye bakılır.' },
      { nodes: ['dogrula', 'oturum'], edges: ['dogrula-oturum'], text: 'Geçerliyse oturum açılır (boşta kalınca 1 saatte kapanır, ADR-3).' },
      { nodes: ['dogrula', 'hata'], edges: ['dogrula-hata'], text: 'Geçersizse hata iletisi gösterilir; bu ekran SRI-51 kapsamında.' },
      { nodes: ['hata', 'kilit'], edges: ['hata-kilit'], text: 'Art arda başarısız denemede artan bekleme süresi uygulanır.' },
    ],
    pins: [],
    suggestion: {
      summary: 'Hata durumunda "Şifremi unuttum" yolu ekleyin; doğrudan hesap kilidine gitmek kullanıcıyı çıkmaza sokuyor.',
      addNodes: [n('sifre', 'Kod yeniden gönder', 'süreç', null, 720, 260)],
      addEdges: [e('hata', 'sifre', 'kod gelmedi')],
      removeNodes: [],
      removeEdges: [],
    },
  },
  {
    id: 'sr-dagitim',
    projectId: 'sr',
    title: 'Dağıtım ve Docker erişimi',
    visibility: 'internal',
    nodes: [
      n('ajan', 'Ajan konteyneri', 'süreç', 'done', 0, 60),
      n('sock', 'docker.sock', 'veri', 'blocked', 260, 0, 'SRI-42'),
      n('proxy', 'Socket proxy', 'süreç', 'doing', 260, 130, 'SRI-42'),
      n('host', 'Host Docker', 'dış', 'done', 520, 60),
    ],
    edges: [e('ajan', 'sock', 'doğrudan'), e('ajan', 'proxy', 'izin listesi'), e('sock', 'host'), e('proxy', 'host')],
    mermaid: 'flowchart LR\n  ajan[Ajan konteyneri] -- doğrudan --> sock[(docker.sock)]\n  ajan -- izin listesi --> proxy[Socket proxy]\n  sock --> host([Host Docker])\n  proxy --> host',
    steps: [
      { nodes: ['ajan', 'sock'], edges: ['ajan-sock'], text: 'Şu an ajan konteyneri soketi doğrudan görüyor; bu konteynerden çıkışa kapı açar.' },
      { nodes: ['ajan', 'proxy'], edges: ['ajan-proxy'], text: 'Önerilen yol: ajan yalnız izin listeli proxy ile konuşur.' },
      { nodes: ['proxy', 'host'], edges: ['proxy-host'], text: 'Proxy yalnız gerekli çağrıları host Docker\'a iletir.' },
    ],
    pins: [{ nodeId: 'sock', questionId: 's-14' }],
    suggestion: {
      summary: 'Doğrudan soket bağlantısını kaldırın (S-14 önerisi proxy ise bu kenar gereksiz kalır).',
      addNodes: [],
      addEdges: [],
      removeNodes: [],
      removeEdges: ['ajan-sock'],
    },
  },
  {
    id: 'sr-yedek',
    projectId: 'sr',
    title: 'Yedekleme',
    visibility: 'internal',
    nodes: [
      n('veri', 'Üretim verisi', 'veri', 'done', 0, 60),
      n('betik', 'Yedek betiği', 'süreç', 'done', 240, 60, 'SRI-52'),
      n('hedef', 'Yedek hedefi', 'veri', null, 480, 60, 'SRI-70'),
    ],
    edges: [e('veri', 'betik', 'gece'), e('betik', 'hedef')],
    mermaid: 'flowchart LR\n  veri[(Üretim verisi)] -- gece --> betik[Yedek betiği]\n  betik --> hedef[(Yedek hedefi)]',
    steps: [
      { nodes: ['veri', 'betik'], edges: ['veri-betik'], text: 'Betik her gece üretim verisini okur.' },
      { nodes: ['betik', 'hedef'], edges: ['betik-hedef'], text: 'Kopya hedefe yazılır; hedef şu an tek yerel disk (S-16).' },
    ],
    pins: [{ nodeId: 'hedef', questionId: 's-16' }],
    suggestion: null,
  },
  {
    id: 'tt-akis',
    projectId: 'tt',
    title: 'İstekten spec imzasına',
    visibility: 'internal',
    nodes: [
      n('istek', 'CEO isteği', 'dış', 'done', 0, 60),
      n('spec', 'Spec taslağı', 'süreç', 'done', 240, 60),
      n('kapi', 'Kapılar', 'süreç', 'doing', 480, 60, 'TTB-5'),
      n('imza', 'CEO imzası', 'karar', 'todo', 720, 60, 'TTB-5'),
    ],
    edges: [e('istek', 'spec'), e('spec', 'kapi'), e('kapi', 'imza')],
    mermaid: 'flowchart LR\n  istek([CEO isteği]) --> spec[Spec taslağı]\n  spec --> kapi[Kapılar]\n  kapi --> imza{CEO imzası}',
    steps: [
      { nodes: ['istek', 'spec'], edges: ['istek-spec'], text: 'İstek sohbetten gelir, analist spec taslağını yazar.' },
      { nodes: ['spec', 'kapi'], edges: ['spec-kapi'], text: 'Spec-critic, appsec ve mimari kurul kapıları paralel çalışır.' },
      { nodes: ['kapi', 'imza'], edges: ['kapi-imza'], text: 'Kapılar geçince CEO passkey ile imzalar; imzasız kod yazılmaz.' },
    ],
    pins: [{ nodeId: 'imza', questionId: 's-3' }],
    suggestion: null,
  },
  {
    id: 'tw-kota',
    projectId: 'tw',
    title: 'Kota aşımı',
    visibility: 'internal',
    nodes: [
      n('istek', 'API isteği', 'süreç', 'done', 0, 60, 'TWI-5'),
      n('kota', 'Kota dolu mu?', 'karar', 'doing', 240, 60, 'TWI-5'),
      n('kuyruk', 'Kuyruğa al', 'süreç', 'todo', 480, 0, 'TWI-6'),
      n('hata', 'Hata göster', 'süreç', 'todo', 480, 130),
    ],
    edges: [e('istek', 'kota'), e('kota', 'kuyruk', 'evet'), e('kota', 'hata', 'evet (alternatif)')],
    mermaid: 'flowchart LR\n  istek[API isteği] --> kota{Kota dolu mu?}\n  kota -- evet --> kuyruk[Kuyruğa al]\n  kota -- evet (alternatif) --> hata[Hata göster]',
    steps: [
      { nodes: ['istek', 'kota'], edges: ['istek-kota'], text: 'Her istekte kalan kota denetlenir.' },
      { nodes: ['kota', 'kuyruk', 'hata'], edges: ['kota-kuyruk', 'kota-hata'], text: 'Kota doluysa iki yol var; hangisinin seçileceği S-5\'te sorulu.' },
    ],
    pins: [{ nodeId: 'kota', questionId: 's-5' }],
    suggestion: null,
  },
  {
    id: 'ia-rapor',
    projectId: 'ia',
    title: 'Haftalık rapor',
    visibility: 'customer',
    nodes: [
      n('cek', 'Veri çek', 'süreç', 'done', 0, 60),
      n('analiz', 'Analiz', 'süreç', 'done', 240, 60, 'IAN-18'),
      n('rapor', 'Rapor üret', 'süreç', 'doing', 480, 60, 'IAN-14'),
    ],
    edges: [e('cek', 'analiz'), e('analiz', 'rapor')],
    mermaid: 'flowchart LR\n  cek[Veri çek] --> analiz[Analiz]\n  analiz --> rapor[Rapor üret]',
    steps: [
      { nodes: ['cek', 'analiz'], edges: ['cek-analiz'], text: 'Instagram verisi çekilir ve analiz edilir.' },
      { nodes: ['analiz', 'rapor'], edges: ['analiz-rapor'], text: 'Haftalık rapor müşteri diline çevrilip üretilir.' },
    ],
    pins: [],
    suggestion: null,
  },
]

/** Diyagram id → [oluşturma, güncelleme] (dakika önce). */
const DATES: Record<string, [number, number]> = {
  'sr-giris': [60 * 24 * 9, 60 * 3],
  'sr-dagitim': [60 * 24 * 6, 60 * 2],
  'sr-yedek': [60 * 24 * 12, 60 * 24 * 4],
  'tt-akis': [60 * 24 * 5, 60 * 24],
  'tw-kota': [60 * 24 * 4, 60 * 24 * 2],
  'ia-rapor': [60 * 24 * 14, 60 * 24 * 7],
}

export const diagrams: Diagram[] = RAW.map((r) => ({ id: r.id, projectId: r.projectId, title: r.title, visibility: r.visibility, nodes: r.nodes, edges: r.edges, mermaid: r.mermaid, steps: r.steps, version: 1, createdAt: ago(DATES[r.id]?.[0] ?? 60 * 24 * 3), updatedAt: ago(DATES[r.id]?.[1] ?? 60 * 24) }))

export const diagramPins: DiagramPin[] = RAW.flatMap((d) => d.pins.map((p) => ({ id: `dp-${d.id}-${p.nodeId}`, diagramId: d.id, nodeId: p.nodeId, questionId: p.questionId, by: 'software-architect', at: ago(60 * 24 * 2) })))

export const diagramProposals: DiagramProposal[] = RAW.flatMap((d) =>
  d.suggestion ? [{ id: `dg-${d.id}`, diagramId: d.id, ...d.suggestion, status: 'pending' as const, by: 'software-architect', at: ago(60 * 2), decidedAt: null }] : [],
)

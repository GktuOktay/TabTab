/** TabTab mock veri modeli. Ortak taban her kayıtta aynıdır (PROTOTIP.md). */
import type { ChangeReport, DraftValue, QuestionKind, QuestionTypeSpec, RecommendedValue, TypedValue } from './question-types.js'

export type Visibility = 'customer' | 'internal'

/** Neden zinciri: Amaç → İsterler → Sorular → Kararlar → Spec'ler → Görevler → Ajan işi → Teslimler. */
export interface Links {
  /** Bu kaydın nereden geldiği (kayıt id'leri). */
  from: string[]
  /** Bu kaydın doğurduğu (kayıt id'leri). */
  to: string[]
}

export interface BaseRecord {
  id: string
  /** İnsan okur numara: S-14, SRI-51, spec-0004. */
  key: string
  title: string
  status: string
  phaseId: string | null
  projectId: string
  visibility: Visibility
  links: Links
  createdAt: string
  updatedAt: string
}

export interface Comment {
  id: string
  /** 'ceo' ya da ajan id'si. */
  author: string
  text: string
  at: string
  /** Netleştirme dizisi ve ajan yorumları `internal`: müşteri görünümünde gizlenir (spec-0005). Yoksa mevcut davranış. */
  visibility?: 'internal' | 'customer'
}

/* ---------- proje, faz, iş paketi, görev ---------- */

/** Proje bağlantısı (canlı site, depo, panel…). `BaseRecord.links` neden zinciridir; bu alan dış adresler içindir. */
export interface ProjectLink {
  label: string
  url: string
}

export interface Project extends BaseRecord {
  /** Beklemede = `paused`, Tamamlandı = `completed`. */
  status: 'active' | 'paused' | 'completed' | 'archived'
  /** İki harfli kısa ad (avatar). */
  short: string
  color: string
  /** Yüklenen logo (PNG/SVG/JPG dataURL) ya da null: null ise renkli kod karesi çizilir. */
  logo: string | null
  /** Müşteri adı. */
  client: string
  description: string
  /** Başlangıç ve hedef bitiş (YYYY-MM-DD). */
  startDate: string
  targetDate: string
  /** Depo yolu ya da URL. */
  repo: string
  /** Sorumlu ajanlar (Agent.id). */
  agents: string[]
  tags: string[]
  /** Dış bağlantılar (canlı site…). */
  externalLinks: ProjectLink[]
  activePhaseId: string
}

export interface Phase extends BaseRecord {
  status: 'planned' | 'active' | 'done'
  /** 0-100 */
  progress: number
  start: string
  end: string
  /** Müşteriye gösterilen sade açıklama (müşteri planı). */
  customerSummary: string
}

export interface WorkPackage extends BaseRecord {
  status: 'planned' | 'active' | 'done'
  /** İş paketi duraklatıldı (ajanlar yeni iş almaz). */
  paused: boolean
}

/* ---------- İşler (Issue): Plane benzeri iş modeli. `Task` geçiş takma adıdır. ---------- */

/** Durum grupları (Plane): Backlog · Başlanmadı · Başladı · Tamamlandı · İptal. */
export type StateGroup = 'backlog' | 'unstarted' | 'started' | 'completed' | 'canceled'
/** Proje iş akışının durum kısa adı: Backlog, Spec/imza bekliyor (blocked), Yapılacak, Devam ediyor, İncelemede, Tamam, İptal. */
export type IssueStatus = 'backlog' | 'blocked' | 'todo' | 'doing' | 'review' | 'done' | 'canceled'
export type TaskStatus = IssueStatus
export type Priority = 'urgent' | 'high' | 'medium' | 'low' | 'none'

/** Proje başına iş akışı durumu. `id` = `<projectId>-<slug>`. */
export interface IssueState {
  id: string
  projectId: string
  slug: IssueStatus
  name: string
  group: StateGroup
  color: string
  order: number
  /** Kanban sütunu WIP sınırı (sunucuda); yok/null = sınırsız. */
  wipLimit?: number | null
}

export interface Label {
  id: string
  projectId: string
  name: string
  color: string
}

/** Haftalık dilim. `status` start/end'e göre seed'de verilir; `updateCycle` ile değişir. */
export interface Cycle {
  id: string
  projectId: string
  name: string
  description: string
  start: string
  end: string
  status: 'upcoming' | 'active' | 'completed'
}

/** Modül = faz karşılığı iş grubu. */
export interface Module {
  id: string
  projectId: string
  name: string
  description: string
  phaseId: string | null
  /** 'ceo' ya da ajan id'si. */
  lead: string | null
  start: string
  end: string
  status: 'planned' | 'active' | 'done'
}

export type RelationType = 'blocks' | 'blocked_by' | 'relates' | 'duplicate'
export interface IssueRelation {
  type: RelationType
  issueId: string
}

export interface IssueComment extends Comment {
  edited?: boolean
}

/** Kim neyi ne zaman değiştirdi. `field` boş = olay (oluşturuldu, yorum). */
export interface IssueActivity {
  id: string
  actor: string
  kind: 'created' | 'updated' | 'comment' | 'relation' | 'archived'
  field?: string
  from?: string
  to?: string
  at: string
}

export interface IssueRef {
  kind: 'spec' | 'question' | 'decision' | 'delivery' | 'doc'
  id: string
  label: string
}

export interface IssueAttachment {
  id: string
  name: string
  size: string
  at: string
}

/** spec-0043: görev alanları; temizlenen alan bulunmaz. `verifyCmd` hiçbir zaman çalıştırılmaz. */
export interface IssueTask {
  taskCode?: string
  verifyCmd?: string
  fileOwnership?: string[]
  skillsRequired?: string[]
  checklist?: Array<{ kind: 'dor' | 'dod'; text: string; done: boolean }>
  deliverableRefs?: string[]
}

/** spec-0043: açık bağımlılıklar; çağıranın göremedikleri yalnız sayılır. */
export interface OpenDependencies {
  keys: string[]
  hidden: number
}

export interface Issue extends BaseRecord {
  /** Durum kısa adı (stateId ile hep birlikte güncellenir). */
  status: IssueStatus
  stateId: string
  /** Markdown. */
  description: string
  priority: Priority
  /** Ajan id'si ya da 'ceo'. Spec §20.9: tek atanan (`assignee`); dizi biçimi ön yüz uyumu için, en çok 1 öğe. */
  assignees: string[]
  labelIds: string[]
  cycleId: string | null
  /** Birincil modül (`moduleIds[0]`). */
  moduleId: string | null
  /** Modül kümesi (§20.9 `IssuePatch.moduleIds`, tam küme); sunucu doldurur. */
  moduleIds?: string[]
  /** Tahmin (saat). */
  estimate: number
  startDate: string | null
  dueDate: string | null
  parentId: string | null
  relations: IssueRelation[]
  /** Spec, soru, karar, teslim, belge bağlantıları (BaseRecord.links'ten ayrı: nedensellik zinciri değil, görünür bağ). */
  refs: IssueRef[]
  attachments: IssueAttachment[]
  comments: IssueComment[]
  activity: IssueActivity[]
  /** Yorum sayısı (http: SQL sayımı; mock'ta `comments.length`). */
  commentCount?: number
  paused: boolean
  archived: boolean
  /** Projedeki sıra numarası (SRI-51 -> 51). */
  sequence: number
  /** Geçiş alanları: iş paketi ve spec maddesi (Plan/Ajanlar ekranları). */
  workPackageId: string | null
  specRef: string | null
  /** §20.2: iş imzasız spec yüzünden engellendiyse o spec (elle `blocked` = null/undefined). */
  blockedBySpecId?: string | null
  /** §20.2: engellenmeden önceki durum; imzada bu duruma dönülür. */
  blockedPrevStatus?: IssueStatus | null
  /** Kanban elle sıra anahtarı (kesirli dizin; sözlük sırası). Sunucu doldurur. */
  sortKey?: string
  openDependencies?: OpenDependencies
  task?: IssueTask
}

/** Geçiş takma adı: eski kodda `Task` yazılan her yer `Issue`dur. */
export type Task = Issue

/* ---------- soru, karar, spec, onay ---------- */

export interface QuestionOption {
  id: string
  label: string
  pros: string
  cons: string
  /** WP-12: "diyagramda göster" bağı (diyagram + düğümler). */
  diagram?: { diagramId: string; nodeIds: string[] } | undefined
}

export interface QuestionAnswer {
  /** null = "Hiçbiri, şöyle olsun". */
  optionId: string | null
  custom?: string
  comment: string
  by: 'ceo'
  at: string
  /** WP-12: tipli cevap (çoklu seçim, sıralama, evet/hayır, sayı, tarih, metin). */
  value?: TypedValue | undefined
}

/** spec-0042: soru kuralı ihlal kodları (sıra: `QUESTION_RULE_CODES`). */
export type QuestionRuleCode = 'recommendation_missing' | 'source_missing' | 'rollback_missing' | 'options_missing' | 'question_multiple' | 'question_too_long'
/** spec-0042: ajan başına kural kipi. */
export type QuestionRules = 'warn' | 'reject'

export interface Question extends BaseRecord {
  /**
   * `decided` = sunucudaki `converted` (cevaplanıp karara dönüşmüş; eşleme `QUESTION_STATUS_FROM_API`, §20.9 C-20);
   * `withdrawn` = geri çekildi. `clarification_requested` = CEO netleştirme istedi; soru açık kalır, top ajandadır (spec-0005).
   */
  status: 'open' | 'clarification_requested' | 'answered' | 'decided' | 'withdrawn'
  /** Soruyu açan ajan id'si. */
  askedBy: string
  /** Bağlam ve anlatım gövdesi (markdown). */
  body: string
  options: QuestionOption[]
  /** Ajanın önerdiği şık. */
  recommendedOptionId: string | null
  answer: QuestionAnswer | null
  comments: Comment[]
  /** Soru turu: aynı turdaki soruların ortak anahtarı. */
  roundId: string | null
  decisionId: string | null
  /** Sunucu alanları (isteğe bağlı): ajanın serbest metin önerisi, kaynak, geri çekme gerekçesi, cevap sırası. */
  recommendation?: string | null
  source?: string | null
  /** spec-0042: geri dönüş maliyeti. */
  rollbackCost?: string | null
  withdrawnReason?: string | null
  answerSeq?: number
  /** WP-12: soru türü (eksikse `single`), türe özgü sınırlar, önerilen değer, tur başlığı, CEO taslağı, "cevabınla değiştirdim" kayıtları. */
  kind?: QuestionKind | undefined
  typeSpec?: QuestionTypeSpec | undefined
  recommendedValue?: RecommendedValue | null | undefined
  roundTitle?: string | null | undefined
  draft?: { value: DraftValue | null; comment: string; at: string } | null | undefined
  changeReports?: ChangeReport[] | undefined
}

export interface DecisionOption {
  id: string
  label: string
  summary: string
}

export interface Decision extends BaseRecord {
  status: 'proposed' | 'accepted' | 'superseded'
  kind: 'adr' | 'karar'
  context: string
  options: DecisionOption[]
  criteria: string[]
  /** scores[optionId][criterion index] = 1-5 */
  scores: Record<string, number[]>
  chosenOptionId: string | null
  rationale: string
  consequences: string
  supersededBy: string | null
  sourceQuestionId: string | null
  /** Sunucu modunda kaynak sorunun anahtarı (liste bağlantısı için). */
  sourceQuestionKey?: string | null
  comments: Comment[]
  /** Kaynak sistemde verilmiş karar (ADR-0009). */
  decided?: { source: string; at: string | null } | null
  /** Başlık gövdeden türetildiyse özgün başlık. */
  originalTitle?: string | null
}

export type GateName = 'spec-critic' | 'appsec' | 'architecture-board'
export type GateStatus = 'pending' | 'passed' | 'failed' | 'na'

export interface SpecFinding {
  id: string
  gate: GateName
  severity: 'low' | 'medium' | 'high'
  text: string
  open: boolean
  /** Bulgunun yazıldığı sürüm (yalnız sunucu; açık bulgu sürümde kalır, §20.1). */
  versionN?: number
}

export interface SpecSignature {
  by: 'ceo'
  at: string
  version: string
  /** `session`: oturumlu süper admin imzası (ADR-0008); `passkey`: isteğe bağlı WebAuthn; `demo`: demo-seed satırı (örnek etiketi, geçerli sayılmaz). */
  method: 'session' | 'passkey' | 'demo'
  /** İmzalanan gövdenin özeti (`mocks/hash.ts`): imzadan sonra metin değiştiyse uyuşmaz. */
  bodyHash: string
  /** İmza anındaki gövde: "imzadan sonra değişen paragraf" bununla karşılaştırılır. */
  body: string
}

/** Sürüm değişince düşen imza: kayıt silinmez, geçmişe taşınır. */
export interface RevokedSignature extends SpecSignature {
  revokedAt: string
  /** Düşüren sürüm notu. */
  reason: string
}

/** Spec'in projesinin imza kaynağı (spec-0046 REQ-1). */
export type SignatureSource = 'tabtab' | 'git'

/** Kural girdisi; yoksa `tabtab`. API yanıtının parçası olmadığı için `Spec`'ten ayrıdır. */
export interface SignatureSourced {
  signatureSource?: SignatureSource
}

export interface Spec extends BaseRecord {
  status: 'draft' | 'review' | 'awaiting_signature' | 'signed' | 'changes_requested' | 'rejected'
  version: string
  lane: 0 | 1 | 2 | 3
  gates: Array<{ name: GateName; status: GateStatus; reportSha256?: string | null }>
  findings: SpecFinding[]
  signature: SpecSignature | null
  /** Düşen imzalar (en yeni sonda). */
  signatureHistory: RevokedSignature[]
  body: string
  versions: Array<{ version: string; at: string; summary: string }>
  comments: Comment[]
  /** Spec'i açan: 'ceo' ya da ajan id'si (K-8a). Eski kayıtta yok = bilinmiyor. */
  author?: string
  /** Güncel sürümü yazan token (K-8b). CEO ya da bilinmeyen için undefined/null. */
  authorTokenId?: string | null
  /** Kapı sonucunu yazan token'lar: gate -> token id (güncel sürüm; K-8b ve KR-1 uyarısı için). */
  gateTokens?: Partial<Record<GateName, string>>
  /** Bu spec'ten türetilen karar (sunucu). */
  decisionId?: string | null
  /** Kapıyı yazan ajan: gate -> agent id (`gateTokens` ile aynı anahtarlar). */
  gateAgents?: Partial<Record<GateName, string>>
  /** KR-1 / KA-35: kapı bağımsızlığı özeti; sunucu hesaplar (`gateIndependence()`). */
  gateIndependence?: GateIndependence
  /** Token'ı spec sürümünü ya da başka bir kapıyı yazanla aynı olan kapılar. */
  sharedTokenGates?: GateName[]
  /** ADR-0009: dış sistemde imzalı/imzalanabilir görünen spec; TabTab'ta imzalı sayılmaz (bilgi amaçlı). */
  externalSigned?: { status: 'signed' | 'signable'; source: string; at: string | null } | null
  /** Başka türe taşındıysa yeni kayıt (eski adres yönlenir). */
  movedTo?: { type: 'report'; id: string; key: string } | null
}

/** `independent`: yazan ve kapıyı yazan farklı kimlik; `same_token`: aynı token; `same_os_user`: farklı token, aynı ajan OS kullanıcısı (§19.1 KR-1). */
export type GateIndependence = 'independent' | 'same_token' | 'same_os_user'

export type ApprovalType = 'imza' | 'push' | 'deploy' | 'silme'

export interface Approval extends BaseRecord {
  status: 'pending' | 'approved' | 'rejected'
  type: ApprovalType
  /** Ne yapılacak. */
  action: string
  impact: string
  reversible: boolean
  evidence: string[]
  requestedBy: string
  specId: string | null
  decision: { by: 'ceo' | 'policy'; at: string; note: string } | null
  /** İmza onayında hangi spec sürümü için (sunucu). */
  versionN?: number | null
  /** Açılırken geçerli onay politikası kipi (WP-14): `session` ise karar passkey istemez. */
  authMode?: 'webauthn' | 'session' | 'auto'
}

/* ---------- diğer kayıt türleri ---------- */

export interface Goal extends BaseRecord {
  status: 'active'
  purpose: string
  objectives: string[]
  principles: string[]
  successCriteria: string[]
}

export interface Requirement extends BaseRecord {
  status: 'new' | 'planned' | 'in_progress' | 'delivered' | 'rejected'
  goalId: string | null
  /** Amaçtaki hedefin sırası (Goal.objectives dizini); hedefe bağlı değilse null. */
  objectiveId: number | null
  deliveryId: string | null
  acceptance: string[]
  requestedBy: string
}

export interface Risk extends BaseRecord {
  status: 'open' | 'mitigating' | 'accepted' | 'closed'
  /** 1-5 */
  probability: number
  /** 1-5 */
  impact: number
  mitigation: string
  ownerId: string | null
}

export interface Delivery extends BaseRecord {
  status: 'planned' | 'in_review' | 'delivered' | 'failed'
  repo: string
  pr: string | null
  ci: 'passed' | 'failed' | 'running' | 'none'
  version: string
  releaseNotes: string
}

/** "Beklenenler": CEO'nun yapması gereken, karar ya da onay olmayan iş. Anahtar B-n. */
export interface Expectation extends BaseRecord {
  status: 'open' | 'done'
  kind: 'takildi' | 'engel' | 'ci' | 'rapor' | 'is'
  /** Kısa ipucu: "47 dk bekliyor". */
  hint: string
  /** İşin yapılacağı sayfa. */
  to: string
  /** "Yaptım" notu. */
  note: string
  doneAt: string | null
  /** Sunucu alanları (isteğe bağlı). */
  description?: string
  how?: string | null
  issueId?: string | null
}

export interface Report extends BaseRecord {
  status: 'unread' | 'read'
  authorId: string
  body: string
  attachments: string[]
  /** `haftalik_ozet`: sunucunun ürettiği haftalık CEO özeti. Yoksa düz rapor. */
  kind?: 'rapor' | 'haftalik_ozet'
  /** Haftalık özet için ISO hafta anahtarı (`2026-W47`). */
  period?: string | null
}

export interface Doc extends BaseRecord {
  status: 'draft' | 'published'
  /** Üst klasör kaydı (belge id'si) ya da null. */
  parentId: string | null
  isFolder: boolean
  body: string
}

/* ---------- ajan, sohbet, bildirim ---------- */

export type AgentRole =
  | 'business-analyst'
  | 'software-architect'
  | 'qa-engineer'
  | 'appsec'
  | 'react-engineer'
  | 'devops-sre'
  | 'delivery-manager'
  | 'spec-critic'

export interface Agent {
  id: string
  role: AgentRole
  /** Avatar yazısı: BA, AR, QA, SEC… */
  short: string
  color: string
  status: 'working' | 'idle' | 'stuck'
  /** CEO duraklattı (durum alanından bağımsız). */
  paused: boolean
  currentTaskId: string | null
  currentLabel: string | null
  /** Çalışma süresi (dk). */
  minutes: number
}

export interface ChatMessage {
  id: string
  /** Kanal id'si: proje id'si ya da `'genel'` (Genel kanal). */
  projectId: string
  /** 'ceo' ya da ajan id'si. */
  author: string
  text: string
  createdAt: string
  /** Mesajın önizleme olarak gösterdiği diyagram id'si. */
  diagramId?: string
}

/** Sohbet kanalı: her proje için bir kanal + Genel (`projectId: null`). `lastReadAt` okunmamış sayısını belirler. */
export interface ChatChannel {
  /** Proje id'si ya da `'genel'`. */
  id: string
  projectId: string | null
  /** Son okuma (ISO); hiç okunmadıysa boş metin. */
  lastReadAt: string
}

export type NotificationKind = 'soru' | 'onay' | 'bildirim'

export interface AppNotification {
  id: string
  kind: NotificationKind
  title: string
  /** "business-analyst · Atlas Stok" */
  meta: string
  projectId: string
  /** Müşteri görünümünde yalnız 'customer' görünür; iç kayıtlar 'internal'. */
  visibility: Visibility
  read: boolean
  urgent: boolean
  tone?: 'success' | 'danger' | 'info' | 'warning' | 'teal'
  /** Tıklanınca gidilecek adres. */
  to: string
  /** İlgili kayıt id'si (soru/onay/görev…). */
  recordId: string | null
  createdAt: string
  /** WP-13: tercih kanalı, kayıt türü ve bildirimden doğrudan eylemler (http modunda sunucudan). */
  channel?: 'soru' | 'onay' | 'bildirim' | 'bahsedilme' | 'ajan_raporu' | 'rapor'
  recordType?: string | null
  actions?: NotificationAction[]
}

export type NotificationAction =
  | { type: 'answer'; questionId: string; options: Array<{ id: string; label: string }> }
  | { type: 'open'; to: string }
  | { type: 'complete'; expectationId: string }

export interface Counts {
  /** Açık sorular (kapsam ve müşteri görünümüne göre). */
  questions: number
  /** Bekleyen onaylar. */
  approvals: number
  /** Açık Beklenenler (B-n). */
  expectations: number
  /** Okunmamış bildirimler (kind=bildirim). */
  notifications: number
}

/* ---------- diyagram (mimari) ---------- */

export type DiagramNodeStatus = 'done' | 'doing' | 'todo' | 'blocked'
export type DiagramNodeKind = 'süreç' | 'karar' | 'veri' | 'dış'

export interface DiagramNode {
  id: string
  label: string
  kind: DiagramNodeKind
  status: DiagramNodeStatus | null
  x: number
  y: number
  /** Bağlı iş anahtarı (SRI-51): durum rozeti bu işe gider. */
  issueKey?: string
  /** WP-6: yapışkan not ya da gruplama çerçevesi. */
  shape?: 'not' | 'grup'
  parentId?: string
  w?: number
  h?: number
  /** Topoloji: düğüm türü ve tipli özellikler (bölge türleri `grup` biçimindedir). */
  topo?: TopoNodeInfo
}
export type TopoType = 'server' | 'vm' | 'container' | 'database' | 'volume' | 'reverse_proxy' | 'external_service' | 'user' | 'device' | 'agent' | 'queue' | 'network' | 'network_zone' | 'trust_boundary' | 'environment'
export interface TopoNodeInfo {
  type: TopoType
  props?: Partial<Record<'host' | 'port' | 'image' | 'os' | 'path' | 'env' | 'variant' | 'note', string>>
}
export interface TopoEdgeInfo {
  protocol?: string
  port?: number
  direction?: 'forward' | 'both' | 'none'
  encrypted?: boolean
}
export interface DiagramEdge {
  id: string
  source: string
  target: string
  label?: string
  topo?: TopoEdgeInfo
}
/** Anlatım modu adımı. */
export interface DiagramStep {
  nodes: string[]
  edges: string[]
  text: string
}

/** Diyagram: düğüm/kenar JSON'u tek doğruluk kaynağıdır; `mermaid` ondan türetilen (ya da CEO'nun yazdığı) metindir. */
export interface Diagram {
  id: string
  projectId: string
  title: string
  visibility: Visibility
  nodes: DiagramNode[]
  edges: DiagramEdge[]
  mermaid?: string
  steps: DiagramStep[]
  /** Her değişiklikte (mermaid uygulama, öneri kabulü) artar. */
  version: number
  createdAt: string
  updatedAt: string
}

/** Düğüme ya da kenara iğnelenmiş soru; soru gerçek `Question` kaydıdır. */
export interface DiagramPin {
  id: string
  diagramId: string
  nodeId?: string
  edgeId?: string
  questionId: string
  by: string
  at: string
}

/** CEO'nun düğüm notu: ajanın okuyacağı kayıt. */
export interface DiagramChangeRequest {
  id: string
  diagramId: string
  nodeId: string
  text: string
  status: 'open' | 'handled'
  by: 'ceo'
  at: string
  handledBy: string | null
  handledAt: string | null
}

/** Ajanın diyagram önerisi. Kabul/ret yalnız CEO'dadır. */
export interface DiagramProposal {
  id: string
  diagramId: string
  summary: string
  addNodes: DiagramNode[]
  addEdges: DiagramEdge[]
  removeNodes: string[]
  removeEdges: string[]
  status: 'pending' | 'accepted' | 'rejected'
  by: string
  at: string
  decidedAt: string | null
}

/* ---------- git (taslak model) ---------- */

/** `product`: TabTab'ın kendi deposu (`projectId: null`). `project`: yönetilen bir projenin deposu. İkisi karıştırılmaz. */
export interface Repository {
  id: string
  projectId: string | null
  kind: 'product' | 'project'
  url: string
  defaultBranch: string
}

export interface CommitRef {
  sha: string
  repoId: string
  message: string
  author: string
  at: string
  /** Mesajdaki `[SRI-42]` anahtarlarından; işlere bağlanır. */
  issueKeys: string[]
}

export type CiStatus = 'passed' | 'failed' | 'running' | 'none'

export interface PullRequestRef {
  repoId: string
  number: number
  title: string
  state: 'open' | 'merged' | 'closed'
  ciStatus: CiStatus
  issueKeys: string[]
  url: string
  author: string
  updatedAt: string
}

/* ---------- kimlik ve denetim ---------- */

/** Ajan token kapsamı (spec-0001 §7.1, §9.2). `gate:<kapı>` kapı sonucu yazma yetkisidir. */
export type Scope = 'read' | 'write:issues' | 'write:questions' | 'write:specs' | 'write:comments' | 'write:docs' | 'write:approvals' | 'write:projects' | `gate:${GateName}`

/** Ajanın proje listesi: açık liste ya da tümü (`'*'`). */
export type ProjectAccess = string[] | '*'

/**
 * Eylemi yapan taraf (spec-0001 §7.1 + §20). Yalnız kimlik doğrulama katmanında üretilir; istek gövdesinden gelmez.
 * `ceo`: oturum; `agent`: token (kapsam + proje listesi); `system`: iş/CLI.
 */
export type Principal =
  | { kind: 'ceo'; sessionId?: string; customerView?: boolean }
  | { kind: 'agent'; agentId: string; tokenId: string; scopes: Scope[]; projects: ProjectAccess; via?: 'rest' | 'mcp' }
  | { kind: 'system'; job: string }

export type AuditResult = 'başarılı' | 'reddedildi'

/** Genel denetim kaydı (salt eklemeli): değiştirilemez ve silinemez. */
export interface AuditEvent {
  id: string
  at: string
  /** 'ceo' ya da ajan id'si. */
  actor: string
  /** Store eylemi: signSpec, moveIssue… */
  action: string
  recordType: string
  recordId: string
  /** Okunur özet. Reddedilmişse gerekçe. */
  summary: string
  before: string | null
  after: string | null
  result: AuditResult
  /** Ajanın beyan ettiği kuyruk zamanı (spec-0044); `at` sunucu saatidir. */
  queuedAt?: string
}

/* ---------- iş (work) ayarları ---------- */

export interface ScheduledJob {
  id: string
  title: string
  agentId: string
  rule: string
  next: string
  enabled: boolean
}

export interface IntakeRule {
  role: AgentRole
  lanes: string
  note: string
  enabled: boolean
}

export interface WorkSettings {
  /** Ajanlar uygun işi kendisi alır. */
  autoIntake: boolean
  intake: IntakeRule[]
  jobs: ScheduledJob[]
}

/* ---------- bildirim ayarları ---------- */

export type NotifLevel = 'Acil' | 'Normal' | 'Sessiz'

/** [uygulama içi, masaüstü, ses, önem] */
export type NotifRow = [boolean, boolean, boolean, NotifLevel]

export interface NotifPrefs {
  /** Olay adı → satır (olay listesi: mocks/prefs.ts). */
  matrix: Record<string, NotifRow>
  quiet: boolean
  /** "HH:MM" */
  from: string
  to: string
  group: boolean
  digest: boolean
}

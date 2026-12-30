/**
 * TabTab mock store (zustand). Tek doğruluk kaynağı: ekranlar yerel kopya tutmaz, eylemleri buradan çağırır.
 * Her eylem gerekiyorsa bildirim üretir ve sayaçları günceller; flag göstermesi gereken eylemler `pushFlag` çağırır.
 *
 * KURALLAR STORE'DA ZORLANIR (arayüzdeki kontroller yalnız kolaylıktır; tek güvence bu dosyadır):
 * - Her eylemin son parametresi `as?: Principal` (varsayılan CEO). Ajan yalnız `AGENT_ACTIONS` içindekileri yapabilir
 *   (soru açma, yorum, iş oluşturma/güncelleme, belge yazma, spec sürümü); imza, onay/ret, cevap, karar kabul/yerini alma,
 *   silme ve ayar eylemleri ajan için reddedilir.
 * - Reddedilen eylem: dönüş değeri başarısızlık (`false`/`null`/`{ok:false}`), `hata` flag'i ve denetim kaydı (`audit`, sonuç "reddedildi").
 * - `audit` salt eklemelidir: eylemler yalnız ekler; değiştiren/silen eylem yoktur (`resetMock` yalnız test/geliştirme içindir).
 *   Oturum durumu eylemleri (kapsam, müşteri görünümü, okundu işaretleri) denetim dışıdır.
 *
 * Eylemler (özet):
 * - Genel: setActiveProject, setCustomerView, resetMock
 * - Soru/karar: answerQuestion, convertQuestionToDecision (cevaplanan soru -> 'önerildi' karar; ölçütler şık artı/eksilerinden),
 *   acceptDecision, supersedeDecision, createSpecFromDecision (kabul edilen karar -> spec taslağı), addComment('question' | 'decision', id, text)
 * - Spec/onay: signSpec (ön koşullu; `SignResult` döner), reviseSpec (sürüm artar, imza düşer, kapı sonuçları `pending`e sıfırlanır, durum "İnceleme",
 *   backlog/todo/doing/review işleri yeniden engellenir, onay yeniden açılır), passGate(spec, kapı, sonuç, bulgular) (ajan kendi kapısını işler; hepsi geçince "İmza bekliyor"),
 *   requestSpecChange (gerekçe ister, bağlı onayı kapatır), rejectSpec (KALICI ret, gerekçeli), decideApproval (imza onayında ret = requestSpecChange; imzalı/reddedilmiş spec'in onayı reddedilir)
 * - Kapsam: setScope(ids) (boş = tüm projeler; URL ?p= ile `useScope()` senkronlar)
 * - İşler (Issue): createIssue (`specRef` ile spec->iş bağı), updateIssue(patch -> otomatik etkinlik kaydı), moveIssue(durum), bulkUpdate, addIssueComment,
 *   archiveIssue, setIssueParent, addRelation/removeRelation; imzasız spec'e bağlı iş HİÇBİR durumdan Yapılacak/Devam/İnceleme/Tamam'a geçemez (tek kural: `canStart`; create dahil);
 *   createCycle/updateCycle/deleteCycle, createModule/updateModule/deleteModule, createLabel. Eski görev eylemleri (setTaskStatus, setTaskPaused, createTask) bunlara yönlenir.
 * - create* eylemleri (createIssue/Task/Question/Doc/Cycle/Module/Label) Principal guard'ından geçer, proje ve ad/başlık doğrular; geçersizse `null` döner (denetimde "reddedildi").
 * - Rapor/belge: markReportRead, addDoc, updateDoc; teslim: linkDelivery(teslim, işler)
 * - Sohbet (ajan mesajları ve Genel kanal dahil store'dadır): sendMessage(kanal, metin, as), markChannelRead, scheduleAgentReply (simüle ajan cevabı `sendMessage` + `as: agent`),
 *   createQuestion / createTask / createDoc (mesajdan dönüştürme; `messageId` verilirse mesaj rozeti `messageLinks` ile kayda bağlanır)
 * - Diyagram: createDiagram, applyMermaid (kod -> graf; yalnız CEO), createDiagramPin (düğüm/kenara iğneli gerçek soru), createDiagramRequest (CEO notu; yalnız CEO),
 *   handleDiagramRequest, proposeDiagramChange (ajan önerisi), acceptProposal / rejectProposal (yalnız CEO)
 * - Git: `repositories` (ürün deposu `kind:'product'`, `projectId:null`; projeler `kind:'project'`), `commits`, `pullRequests` (`issueKeys` ile işlere bağlı).
 *   Eylemler: addRepository (proje deposu; yalnız CEO), setProductRepository (ürün deposu; yalnız CEO, ayarlardan), linkPullRequest(issueKey, repoId, no) ve setCiStatus(repoId, no, durum) (ajan yapabilir)
 * - Beklenenler: completeExpectation(id, note) ("Yaptım + not")
 * - İş: toggleAgentPause, toggleWorkPackagePause, setAutoIntake, setIntakeRule, setJobEnabled
 * - Ayarlar: setNotifPrefs (bildirim matrisi, sessiz saatler). Flag üretimi `eventFlag` ile bu ayara uyar:
 *   "Sessiz" olaylar flag'lenmez, sessiz saatte yalnız "Acil" gelir (bildirim merkezine yine yazılır).
 */
import { create } from 'zustand'
import { pushFlag, type FlagInput } from '../ui/flags'
import { keyNumber } from './format'
import { defaultPrefs, flagDecision, loadPrefs, savePrefs, type NotifEvent } from './prefs'
import type {
  Agent,
  AgentRole,
  AppNotification,
  Approval,
  AuditEvent,
  AuditResult,
  ChatChannel,
  ChatMessage,
  CommitRef,
  Decision,
  Delivery,
  Diagram,
  DiagramChangeRequest,
  DiagramEdge,
  DiagramNode,
  DiagramPin,
  DiagramProposal,
  Doc,
  Expectation,
  Cycle,
  Goal,
  Issue,
  IssueActivity,
  IssueRef,
  IssueState,
  IssueStatus,
  Label,
  Module,
  NotifPrefs,
  Priority,
  RelationType,
  Phase,
  Principal,
  Project,
  PullRequestRef,
  Repository,
  Report,
  Requirement,
  Risk,
  Spec,
  SpecFinding,
  GateName,
  CiStatus,
  Question,
  ChangeEntry,
  DraftValue,
  TypedValue,
  TaskStatus,
  WorkPackage,
  WorkSettings,
} from '@tabtab/domain'
import { issueSortKey, midKey } from '@tabtab/domain'
import {
  AGENT_ACTIONS as DOMAIN_AGENT_ACTIONS,
  authorize,
  buildAuditRecord,
  buildDecisionFromQuestion,
  buildSpecFromDecision,
  canAcceptDecision,
  canAnswer,
  canAnswerTyped,
  canReportChange,
  canSaveDraft,
  summarizeTyped,
  canReplyToQuestion,
  canRequestClarification,
  canStart,
  canSupersede,
  canSign,
  checkProject,
  checkRange,
  checkTitle,
  firstDeny,
  planCreateIssue,
  planGate,
  planModuleSet,
  planReject,
  planRelation,
  planDependencyPair,
  cycleInDependency,
  planRequestChange,
  planRevise,
  planSetParent,
  planSign,
  planSubmit,
  routeApproval,
  toMockAuditEvent,
  type AuthzContext,
  type Clock,
  type IdGen,
  type Result,
} from '@tabtab/domain'
import { agents } from './seed/core'
import { goals, phases, projects, workPackages } from './seed/core'
import { CEO, actorOf, mockAgent } from './principal'
import { PROJECT_COLORS, clearSavedProjects, isLogoDataUrl, loadSavedProjects, saveProjects, shortOf, slugify } from './projects'
import { cycles, issueStates, issues, labels, modules, withOpenDependencies } from './seed/issues'
import { decisions, questions } from './seed/questions'
import { approvals, specs } from './seed/specs'
import { deliveries, docs, expectations, reports, requirements, risks } from './seed/misc'
import { chat, generalChat, notifications } from './seed/chat'
import { diagramPins, diagramProposals, diagrams } from './seed/diagrams'
import { commits, pullRequests, repositories } from './seed/git'
import { directionOf, parseMermaid, toMermaid } from './mermaid'
import { pickReplyAgent, replyText } from './agentReply'
import { workSettings } from './seed/work'

export interface MockData {
  projects: Project[]
  phases: Phase[]
  workPackages: WorkPackage[]
  issues: Issue[]
  issueStates: IssueState[]
  labels: Label[]
  cycles: Cycle[]
  modules: Module[]
  questions: Question[]
  decisions: Decision[]
  specs: Spec[]
  approvals: Approval[]
  requirements: Requirement[]
  risks: Risk[]
  deliveries: Delivery[]
  reports: Report[]
  docs: Doc[]
  goals: Goal[]
  expectations: Expectation[]
  agents: Agent[]
  chat: ChatMessage[]
  notifications: AppNotification[]
  /** Sohbet kanalları (her proje + Genel) ve son okuma imleci. */
  channels: ChatChannel[]
  diagrams: Diagram[]
  diagramPins: DiagramPin[]
  diagramRequests: DiagramChangeRequest[]
  diagramProposals: DiagramProposal[]
  /** Git (taslak model): ürün deposu `kind:'product'`, projeler `kind:'project'`. */
  repositories: Repository[]
  commits: CommitRef[]
  pullRequests: PullRequestRef[]
  /** Mesaj id'si -> o mesajdan üretilen kayıt (soru/görev/belge rozeti). */
  messageLinks: Record<string, MessageLink>
  work: WorkSettings
  prefs: NotifPrefs
  /** Genel denetim kaydı: salt eklemeli (en yeni sonda). */
  audit: AuditEvent[]
}

/** Genel kanalın kimliği (mesajlarda `projectId` olarak da kullanılır). */
export const GENERAL = 'genel'

export type ConvertKind = 'soru' | 'gorev' | 'belge'
export interface MessageLink {
  kind: ConvertKind
  recordId: string
}

export interface Session {
  /** Kapsam: görünen proje id'leri. Boş = tüm projeler. URL `?p=` ile iki yönlü senkron (`useScope`). */
  scope: string[]
  /** Geçiş: tek proje kapsamında o proje; aksi hâlde son seçilen proje. Yeni kod `useScope()` kullanır. */
  activeProjectId: string
  /** Müşteri görünümü: yalnız visibility === 'customer' kayıtlar gösterilmeli. */
  customerView: boolean
  /** Simüle ajan cevabı yazılırken: hangi kanalda kim yazıyor (geçici). */
  typing: { channel: string; agent: string } | null
}

export interface AnswerInput {
  /** null = "Hiçbiri, şöyle olsun". */
  optionId: string | null
  custom?: string
  comment?: string
}

/** `updateIssue` ile değiştirilebilen alanlar. */
export type IssuePatch = Partial<Pick<Issue, 'title' | 'description' | 'status' | 'stateId' | 'priority' | 'assignees' | 'labelIds' | 'cycleId' | 'moduleId' | 'moduleIds' | 'estimate' | 'startDate' | 'dueDate' | 'paused' | 'visibility' | 'refs'>> & {
  /** Kanban yerleşimi: yeni üst/alt komşu iş (null = ucu). `sortKey` üretir. */
  position?: { after: string | null; before: string | null }
}

export interface CreateIssueInput {
  projectId: string
  title: string
  description?: string
  status?: IssueStatus
  priority?: Priority
  assignees?: string[]
  labelIds?: string[]
  cycleId?: string | null
  moduleId?: string | null
  moduleIds?: string[]
  phaseId?: string | null
  estimate?: number
  startDate?: string | null
  dueDate?: string | null
  parentId?: string | null
  visibility?: Issue['visibility']
  refs?: IssueRef[]
  /** Sohbet mesajından dönüşüm: Issue.links.from'a yazılır. */
  messageId?: string
  /** Bağlı spec (id): spec->iş bağı kurulur; spec imzasızsa iş "Spec/imza bekliyor" doğar. */
  specRef?: string | null
}

/** `signSpec` sonucu: reddedilirse gerekçe, başarıda Yapılacak'a geçen iş id'leri. */
export type SignResult = { ok: true; unblocked: string[] } | { ok: false; reason: string }

export interface StoreActions {
  setActiveProject: (id: string) => void
  setCustomerView: (on: boolean) => void
  /** Soruyu cevapla; kilitlenir, bildirim üretir, sayaçlar düşer. Yalnız CEO. */
  answerQuestion: (id: string, input: AnswerInput, as?: Principal) => void
  /** WP-12: tipli cevap (çoklu seçim, evet/hayır, sıralama, sayı, tarih, metin). Yalnız CEO. */
  answerTypedQuestion: (id: string, input: { value: TypedValue; comment?: string }, as?: Principal) => boolean
  /** WP-12: yarım tur taslağı (CEO); soru değişmez. */
  saveQuestionDraft: (id: string, input: { value: DraftValue | null; comment?: string }, as?: Principal) => boolean
  /** WP-12: ajan, CEO cevabından doğan değişikliği bildirir ("cevabınla değiştirdim"). Yalnız ajan. */
  reportQuestionChange: (id: string, summary: string, changes?: ChangeEntry[], as?: Principal) => boolean
  /** spec-0005: CEO netleştirme ister; soru açık kalır (`clarification_requested`), metin iç yorum olarak diziye girer. Yalnız CEO. */
  requestClarification: (id: string, text: string, as?: Principal) => boolean
  /** spec-0005: ajan netleştirmeyi yorumla yanıtlar (şık/öneri revizyonu isteğe bağlı); soru yeniden `open` olur ve CEO'ya bildirim gider. Yalnız ajan. */
  replyToQuestion: (id: string, text: string, revise?: { options?: Array<{ label: string; pros?: string; cons?: string }>; recommendation?: string }, as?: Principal) => boolean
  /**
   * Spec'i imzala (passkey simülasyonu). Ön koşul: durum "İmza bekliyor", tüm kapılar geçti/gerekmiyor, açık bulgu 0; yalnız CEO.
   * Reddedilirse `{ok:false, reason}`, hata flag'i ve denetim kaydı. Başarıda bağlı Engelli işleri Yapılacak'a geçirir.
   */
  signSpec: (id: string, as?: Principal) => SignResult
  /** Spec gövdesini yeni sürüm olarak günceller: sürüm artar, imza düşer (geçmişe), bağlı işler yeniden engellenir, bağlı onay yeniden açılır. Not zorunlu. */
  reviseSpec: (id: string, body: string, note: string, as?: Principal) => boolean
  /**
   * Kapı sonucunu işler (spec-critic, appsec, architecture-board). Ajan yalnız kendi kapısını işler; yalnız taslak/incelemedeki spec'te.
   * 'failed' en az bir bulgu ister; 'passed' bulgu kabul etmez ve kapının eski bulgularını kapatır. Tüm kapılar geçince ve açık bulgu kalmayınca spec "İmza bekliyor"a geçer.
   */
  passGate: (id: string, gate: GateName, result: 'passed' | 'failed', findings?: Array<{ severity: SpecFinding['severity']; text: string }>, as?: Principal) => boolean
  /** Taslağı gönderir (SP-8): kapı gerekmiyorsa doğrudan "İmza bekliyor", değilse "İnceleme". Ajan yalnız kendi spec'ini. */
  submitSpec: (id: string, as?: Principal) => boolean
  /** Kabul edilen karardan spec taslağı açar (karar -> spec bağı). Yeni spec id'si. */
  createSpecFromDecision: (decisionId: string, input?: { title?: string; body?: string }, as?: Principal) => string | null
  /** Gerekçe zorunlu; imzalı olmayan spec'e uygulanır; bağlı onayı kapatır. Yalnız CEO. */
  requestSpecChange: (id: string, reason: string, as?: Principal) => boolean
  /** KALICI ret (gerekçe şart; geri dönüşü yoktur). İmza onayındaki "Reddet" bunu değil `requestSpecChange`'i çağırır. Yalnız CEO. */
  rejectSpec: (id: string, reason: string, as?: Principal) => boolean
  /** Ret için not zorunlu. İmza onayı: onay = `signSpec`; ret = `requestSpecChange` (spec "Değişiklik istendi"). Spec zaten imzalı/reddedilmişse ya da kaydı yoksa reddedilir. Yalnız CEO. */
  decideApproval: (id: string, decision: 'approved' | 'rejected', note?: string, as?: Principal) => boolean
  /** Geçiş: `moveIssue` ile aynı. */
  setTaskStatus: (id: string, status: TaskStatus, as?: Principal) => void
  setTaskPaused: (id: string, paused: boolean, as?: Principal) => void

  setScope: (ids: string[]) => void

  /** Yeni iş. Anahtar projede sıradaki numaradır (SRI-61). Etkinlik "oluşturuldu" yazılır. */
  createIssue: (input: CreateIssueInput, as?: Principal) => Issue | null
  /** Alanları günceller; değişen her alan için etkinlik kaydı yazar. `status` ile `stateId` birlikte güvenle verilebilir. Değişiklik yoksa false. İmzasız spec'e bağlı Engelli iş durum değiştiremez. */
  updateIssue: (id: string, patch: IssuePatch, as?: Principal) => boolean
  /** Durum değiştirir (durum kısa adı ya da stateId). Engelli iş açılırsa ilgili Beklenenler kapanır; imzasız spec varsa reddedilir. */
  moveIssue: (id: string, state: string, as?: Principal) => boolean
  /** Aynı yamayı birçok işe uygular. Değişen iş sayısını döndürür. */
  bulkUpdate: (ids: string[], patch: IssuePatch, as?: Principal) => number
  addIssueComment: (id: string, text: string, as?: Principal) => boolean
  /** Kanban sütunu WIP sınırı (null kaldırır). Yalnız CEO; durumu döndürür, reddedilirse null. */
  setStateWip: (projectId: string, stateId: string, limit: number | null, as?: Principal) => IssueState | null
  /** Silmez; arşivler (archived = true). Ajan arşivleyemez. */
  archiveIssue: (id: string, as?: Principal) => boolean
  /** Üst iş ata/kaldır (null). Kendisi, kendi alt işi ya da başka proje reddedilir. */
  setIssueParent: (id: string, parentId: string | null, as?: Principal) => boolean
  /** İlişkiyi iki yana yazar (blocks <-> blocked_by, relates, duplicate). */
  addRelation: (id: string, type: RelationType, targetId: string, as?: Principal) => boolean
  removeRelation: (id: string, targetId: string, as?: Principal) => boolean
  createCycle: (input: { projectId: string; name: string; start: string; end: string; description?: string }, as?: Principal) => Cycle | null
  updateCycle: (id: string, patch: Partial<Omit<Cycle, 'id' | 'projectId'>>, as?: Principal) => void
  /** Cycle'ı siler; işleri cycle'sız kalır. Yalnız CEO. */
  deleteCycle: (id: string, as?: Principal) => void
  createModule: (input: { projectId: string; name: string; start: string; end: string; description?: string; phaseId?: string | null; lead?: string | null }, as?: Principal) => Module | null
  updateModule: (id: string, patch: Partial<Omit<Module, 'id' | 'projectId'>>, as?: Principal) => void
  deleteModule: (id: string, as?: Principal) => void
  createLabel: (input: { projectId: string; name: string; color: string }, as?: Principal) => Label | null
  /** Yeni proje: kimlik, kısa kod ve renk benzersiz olur; iş akışı durumları, etiketler ve ilk faz kurulur. Tarayıcıda saklanır. Yalnız CEO. */
  createProject: (input: ProjectInput, as?: Principal) => Project | null
  /** Proje bilgilerini günceller (logo dahil); geçersiz logo yok sayılır. Tarayıcıda saklanır. Yalnız CEO. */
  updateProject: (id: string, patch: Partial<ProjectInput>, as?: Principal) => void
  /** Kanala mesaj yazar (`as` ile ajan da). Boş metin yok sayılır. */
  sendMessage: (channelId: string, text: string, as?: Principal) => void
  markNotificationRead: (id: string) => void
  markAllNotificationsRead: () => void
  /** Hızlı istek (Tab Tab): bildirim ve sohbet kaydı üretir. Yalnız CEO. */
  createQuickRequest: (input: { text: string; projectId: string; lane: 'auto' | '1' | '2' | '3' }, as?: Principal) => void
  resetMock: () => void

  /** Soru ('question') ya da karara ('decision') yorum ekler. Boş metinde false. */
  addComment: (target: 'question' | 'decision', id: string, text: string, as?: Principal) => boolean
  /** Cevaplanan soru tek tıkla 'önerildi' karara dönüşür (F-13); kabul ayrı eylemdir (`acceptDecision`). Ölçütler şık artı/eksilerinden gelir. Yeni karar id'sini döndürür. Yalnız CEO. */
  convertQuestionToDecision: (questionId: string, as?: Principal) => string | null
  acceptDecision: (decisionId: string, optionId: string, as?: Principal) => boolean
  /** Yeni karar eskisini yerinden eder; eskisi silinmez, bağlanır (F-46). Yeni kararın id'si. */
  supersedeDecision: (decisionId: string, input: { title: string; reason: string }, as?: Principal) => string | null

  markReportRead: (id: string, as?: Principal) => void
  addDoc: (doc: Doc, as?: Principal) => void
  updateDoc: (id: string, patch: Partial<Pick<Doc, 'title' | 'body' | 'visibility'>>, as?: Principal) => void
  /** Teslim kaydını işlere bağlar (iş -> teslim; teslim.links.from'a işler yazılır). Yalnız CEO. */
  linkDelivery: (deliveryId: string, issueIds: string[], as?: Principal) => boolean

  createQuestion: (input: { projectId: string; title: string; body?: string; askedBy?: string; messageId?: string }, as?: Principal) => Question | null
  createTask: (input: { projectId: string; title: string; messageId?: string }, as?: Principal) => Issue | null
  createDoc: (input: { projectId: string; title: string; body?: string; parentId?: string | null; messageId?: string }, as?: Principal) => Doc | null
  /** Kanalı okundu işaretler (`channels[].lastReadAt`). Okunmamış sayısı `unreadCount` seçicisiyle bulunur. */
  markChannelRead: (channelId: string) => void
  /** Simülasyon: CEO mesajından 1-2 sn sonra ilgili ajan `sendMessage(..., {kind:'agent'})` ile cevap yazar; bu sürede `typing` doludur. */
  scheduleAgentReply: (channelId: string, text: string) => void

  /** Yeni diyagram (ajan da çizebilir). Mermaid metni ayrıştırılır; hata `{ok:false,error}`. */
  createDiagram: (input: { projectId: string; title: string; mermaid: string; visibility?: Diagram['visibility'] }, as?: Principal) => { ok: true; id: string } | { ok: false; error: string }
  /** Kod sekmesindeki metni gerçek grafa çevirir (düğüm/kenar JSON'u yenilenir, konum ve bağlı iş korunur). Yalnız CEO. */
  applyMermaid: (diagramId: string, text: string, as?: Principal) => { ok: true } | { ok: false; error: string }
  /** Düğüme (ya da kenara) soru iğneler: gerçek `Question` kaydı açılır, `DiagramPin` ona bağlanır. Ajan da yapabilir. */
  createDiagramPin: (diagramId: string, target: { nodeId?: string; edgeId?: string }, input: { title: string; body?: string }, as?: Principal) => Question | null
  /** CEO'nun düğüm notu -> açık "değişiklik isteği" kaydı (ajan okur). Yalnız CEO. */
  createDiagramRequest: (diagramId: string, nodeId: string, text: string, as?: Principal) => DiagramChangeRequest | null
  /** İsteği "işlendi" yapar (ajan ya da CEO). */
  handleDiagramRequest: (requestId: string, as?: Principal) => boolean
  /** Ajan önerisi: eklenen/silinen düğüm ve kenarlar. Graf değişmez; kabul `acceptProposal` ile. */
  proposeDiagramChange: (diagramId: string, input: { summary: string; addNodes?: DiagramNode[]; addEdges?: DiagramEdge[]; removeNodes?: string[]; removeEdges?: string[] }, as?: Principal) => DiagramProposal | null
  /** Öneriyi grafa uygular (sürüm artar, mermaid yenilenir). Yalnız CEO. */
  acceptProposal: (proposalId: string, as?: Principal) => boolean
  /** Öneriyi reddeder; graf değişmez. Yalnız CEO. */
  rejectProposal: (proposalId: string, as?: Principal) => boolean

  /** Git: projeye depo ekler (yalnız `kind:'project'`, geçerli https/ssh adresi, yinelenen yok). Ürün deposu eklenemez/değiştirilemez. Yalnız CEO. */
  addRepository: (input: { projectId: string; url: string; defaultBranch?: string }, as?: Principal) => Repository | null
  /** Git: ürün deposunun adresini değiştirir (ayarlar ekranı). Yalnız CEO; ajan ve diğer eylemler dokunamaz. */
  setProductRepository: (url: string, as?: Principal) => boolean
  /** Git: var olan PR'ı işe bağlar (`issueKeys`'e anahtar eklenir). Depo işin projesine ait olmalı. Ajan yapabilir. */
  linkPullRequest: (issueKey: string, repoId: string, number: number, as?: Principal) => boolean
  /** Git: PR'ın CI durumunu işler. Ajan yapabilir. */
  setCiStatus: (repoId: string, number: number, ciStatus: CiStatus, as?: Principal) => boolean

  /** "Yaptım + not": beklenen işi kapatır. Yalnız CEO. */
  completeExpectation: (id: string, note: string, as?: Principal) => void

  toggleAgentPause: (id: string, as?: Principal) => void
  toggleWorkPackagePause: (id: string, as?: Principal) => void
  setAutoIntake: (on: boolean, as?: Principal) => void
  setIntakeRule: (role: AgentRole, on: boolean, as?: Principal) => void
  setJobEnabled: (id: string, on: boolean, as?: Principal) => void

  /** Bildirim ayarını (matris, sessiz saatler, gruplama) birleştirir ve tarayıcıda saklar. Yalnız CEO. */
  setNotifPrefs: (patch: Partial<NotifPrefs>, as?: Principal) => void
}

/** Proje oluşturma/düzenleme alanları (kimlik, anahtar, faz sistemce atanır). */
export type ProjectInput = Pick<Project, 'title'> & Partial<Pick<Project, 'short' | 'color' | 'logo' | 'client' | 'description' | 'status' | 'startDate' | 'targetDate' | 'repo' | 'agents' | 'tags' | 'externalLinks'>>

export type MockStore = MockData & Session & StoreActions

/** Kaydedilmiş proje bilgilerini tohumun üstüne bindirir (eski kayıtta eksik alan tohumdan gelir). */
function seedProjects(): Project[] {
  const base = structuredClone(projects)
  const saved = loadSavedProjects()
  if (!saved) return base
  return saved.map((p) => {
    const b = base.find((x) => x.id === p.id)
    const merged = { ...(b ?? blankProject(p.id, p.title)), ...p }
    return { ...merged, logo: isLogoDataUrl(merged.logo) ? merged.logo : null }
  })
}

function blankProject(id: string, title: string): Project {
  const at = new Date().toISOString()
  return { id, key: id.toUpperCase(), title, status: 'active', phaseId: null, projectId: id, visibility: 'customer', links: { from: [], to: [] }, createdAt: at, updatedAt: at, short: shortOf(title), color: PROJECT_COLORS[0], logo: null, client: '', description: '', startDate: at.slice(0, 10), targetDate: at.slice(0, 10), repo: '', agents: [], tags: [], externalLinks: [], activePhaseId: '' }
}

/** Kayıtlı yeni projelerin iş akışı durumu, etiket ve fazı (tohumda olmayanlar) sayfa yenilenince yeniden kurulur. */
const channelsFor = (list: Project[], old: ChatChannel[] = []): ChatChannel[] => [
  ...list.map((p) => old.find((c) => c.id === p.id) ?? { id: p.id, projectId: p.id, lastReadAt: '' }),
  old.find((c) => c.id === GENERAL) ?? { id: GENERAL, projectId: null, lastReadAt: '' },
]

function scaffoldMissing(d: MockData): MockData {
  const states = [...d.issueStates]
  const lbls = [...d.labels]
  const ph = [...d.phases]
  const cyc = [...d.cycles]
  for (const p of d.projects) {
    if (!states.some((x) => x.projectId === p.id)) states.push(...scaffoldStates(p.id))
    if (!lbls.some((x) => x.projectId === p.id)) lbls.push(...scaffoldLabels(p.id))
    if (p.activePhaseId && !ph.some((x) => x.id === p.activePhaseId)) ph.push(scaffoldPhase(p))
  }
  const repos = [...d.repositories]
  for (const p of d.projects) if (p.repo && !repos.some((r) => r.projectId === p.id)) repos.push({ id: `repo-${p.id}`, projectId: p.id, kind: 'project', url: p.repo, defaultBranch: 'main' })
  return { ...d, issueStates: states, labels: lbls, phases: ph, cycles: cyc, repositories: repos, channels: channelsFor(d.projects, d.channels) }
}

const scaffoldStates = (projectId: string): IssueState[] => issueStates.filter((x) => x.projectId === projects[0].id).map((x) => ({ ...x, id: `${projectId}-${x.slug}`, projectId }))
const scaffoldLabels = (projectId: string): Label[] => labels.filter((x) => x.projectId === projects[0].id).map((x) => ({ ...x, id: `${projectId}-${x.id.slice(projects[0].id.length + 1)}`, projectId }))
const scaffoldPhase = (p: Project): Phase => ({ id: p.activePhaseId, key: 'F1', title: 'Başlangıç', status: 'active', progress: 0, start: p.startDate, end: p.targetDate, customerSummary: 'Projenin kurulumu ve ilk adımlar.', projectId: p.id, phaseId: p.activePhaseId, visibility: 'customer', links: { from: [], to: [] }, createdAt: p.createdAt, updatedAt: p.createdAt })

const seed = (prefs: NotifPrefs = defaultPrefs()): MockData => scaffoldMissing({
  projects: seedProjects(),
  phases: structuredClone(phases),
  workPackages: structuredClone(workPackages),
  issues: structuredClone(issues),
  issueStates: structuredClone(issueStates),
  labels: structuredClone(labels),
  cycles: structuredClone(cycles),
  modules: structuredClone(modules),
  // spec-0042: bir örnek soruda geri dönüş maliyeti yazılıdır.
  questions: structuredClone(questions).map((q) => (q.id === 's-16' ? { ...q, rollbackCost: 'Yedek hedefini sonradan taşımak yaklaşık bir gün sürer.' } : q)),
  decisions: structuredClone(decisions),
  specs: structuredClone(specs),
  approvals: structuredClone(approvals),
  requirements: structuredClone(requirements),
  risks: structuredClone(risks),
  deliveries: structuredClone(deliveries),
  reports: structuredClone(reports),
  docs: structuredClone(docs),
  goals: structuredClone(goals),
  expectations: structuredClone(expectations),
  agents: structuredClone(agents),
  chat: [...structuredClone(chat), ...structuredClone(generalChat)],
  notifications: structuredClone(notifications),
  channels: [],
  diagrams: structuredClone(diagrams),
  diagramPins: structuredClone(diagramPins),
  diagramRequests: [],
  diagramProposals: structuredClone(diagramProposals),
  repositories: structuredClone(repositories),
  commits: structuredClone(commits),
  pullRequests: structuredClone(pullRequests),
  messageLinks: {},
  work: structuredClone(workSettings),
  prefs,
  audit: [],
})

let seq = 1000
const nid = (p: string) => `${p}-${++seq}`
const nowIso = () => new Date().toISOString()

let replyTimers: Array<ReturnType<typeof setTimeout>> = []
/** Bekleyen simüle ajan cevaplarını iptal eder (sayfadan çıkışta, testlerde). */
export function cancelAgentReplies() {
  replyTimers.forEach(clearTimeout)
  replyTimers = []
  if (useStore.getState().typing) useStore.setState({ typing: null })
}

function mk(n: Omit<AppNotification, 'id' | 'createdAt' | 'read' | 'urgent' | 'visibility'> & Partial<Pick<AppNotification, 'urgent' | 'visibility'>>): AppNotification {
  return { id: nid('n'), createdAt: nowIso(), read: false, urgent: false, visibility: 'internal', ...n }
}

const today = () => nowIso().slice(0, 10)

/** Kaynağı `ids` içinde olan açık Beklenenler'i kapatır. */
function closeExpectations(list: Expectation[], ids: string[], note: string, at: string): Expectation[] {
  return list.map((e) => (e.status === 'open' && e.links.from.some((f) => ids.includes(f)) ? { ...e, status: 'done', note, doneAt: at, updatedAt: at } : e))
}

/** Olay bazlı flag: bildirim ayarına (kanal, "Sessiz", sessiz saat) uyar. */
function eventFlag(event: NotifEvent, input: FlagInput) {
  const d = flagDecision(useStore.getState().prefs, event)
  if (d.show) pushFlag({ ...input, urgent: d.urgent || input.urgent })
}

const messageLinkPatch = (s: MockData, messageId: string | undefined, kind: ConvertKind, recordId: string) => (messageId ? { messageLinks: { ...s.messageLinks, [messageId]: { kind, recordId } } } : {})

const projectName = (s: MockData, id: string) => s.projects.find((p) => p.id === id)?.title ?? id

const PRIORITY_NAME: Record<Priority, string> = { urgent: 'Acil', high: 'Yüksek', medium: 'Orta', low: 'Düşük', none: 'Yok' }
const FIELD_NAME: Record<string, string> = {
  title: 'Başlık',
  description: 'Açıklama',
  status: 'Durum',
  priority: 'Öncelik',
  assignees: 'Atanan',
  labelIds: 'Etiket',
  cycleId: 'Cycle',
  moduleId: 'Modül',
  moduleIds: 'Modül',
  estimate: 'Tahmin',
  startDate: 'Başlangıç',
  dueDate: 'Bitiş',
  paused: 'Duraklatma',
  visibility: 'Görünürlük',
  refs: 'Bağlantılar',
}

const stateName = (s: MockData, projectId: string, slug: string) => s.issueStates.find((x) => x.projectId === projectId && x.slug === slug)?.name ?? slug

function stateActivity(s: MockData, t: Issue, to: IssueStatus, at: string, actor: string): IssueActivity {
  return { id: nid('a'), actor, kind: 'updated', field: 'Durum', from: stateName(s, t.projectId, t.status), to: stateName(s, t.projectId, to), at }
}

/** Alan değerini etkinlik satırı için okunur metne çevirir. */
function showValue(s: MockData, t: Issue, field: string, v: unknown): string {
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)) return '—'
  if (field === 'status') return stateName(s, t.projectId, String(v))
  if (field === 'priority') return PRIORITY_NAME[v as Priority] ?? String(v)
  if (field === 'labelIds') return (v as string[]).map((id) => s.labels.find((l) => l.id === id)?.name ?? id).join(', ')
  if (field === 'cycleId') return s.cycles.find((c) => c.id === v)?.name ?? String(v)
  if (field === 'moduleId') return s.modules.find((m) => m.id === v)?.name ?? String(v)
  if (field === 'moduleIds') return (v as string[]).map((id) => s.modules.find((m) => m.id === id)?.name ?? id).join(', ')
  if (field === 'paused') return v ? 'Duraklatıldı' : 'Devam'
  if (field === 'refs') return `${(v as IssueRef[]).length} bağlantı`
  if (field === 'description') return 'güncellendi'
  if (Array.isArray(v)) return v.join(', ')
  return String(v)
}

/** İşin sıralı modül kümesi (ilk öğe birincil); seed işleri yalnız `moduleId` taşıyabilir. */
const modulesOf = (t: Pick<Issue, 'moduleId' | 'moduleIds'>): string[] => t.moduleIds ?? (t.moduleId ? [t.moduleId] : [])

const withModules = (t: Issue, ids: string[]): Issue => ({ ...t, moduleId: ids[0] ?? null, moduleIds: ids })

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Bir yamayı işe uygular; değişen alanlar için etkinlik üretir. Değişiklik yoksa null. */
function applyIssuePatch(s: MockData, t: Issue, patch: IssuePatch, actor: string, at: string): Issue | null {
  const { position, ...rest } = patch
  const p: IssuePatch = { ...rest }
  let sortKey: string | undefined
  if (position) {
    const keyOf = (id: string | null) => (id === null ? '' : s.issues.find((x) => x.id === id && x.projectId === t.projectId) ? issueSortKey(s.issues.find((x) => x.id === id)!) : null)
    const a = keyOf(position.after)
    const b = keyOf(position.before)
    if (a === null || b === null) return null
    sortKey = b === '' || a < b ? midKey(a, b) : midKey(a, '')
  }
  if (p.stateId && !p.status) p.status = s.issueStates.find((x) => x.id === p.stateId)?.slug
  if (p.status) p.stateId = `${t.projectId}-${p.status}`
  // Modül: küme sıralı, ilk öğe birincil (domain `planModuleSet`); yalnız `moduleId` kümeyi silmez.
  const curModules = modulesOf(t)
  if (p.moduleId !== undefined || p.moduleIds !== undefined) {
    const set = planModuleSet(curModules, p.moduleIds, p.moduleId)
    delete p.moduleId
    delete p.moduleIds
    if (set) p.moduleIds = set
  }
  const activity: IssueActivity[] = []
  const next: Issue = { ...t }
  for (const [field, value] of Object.entries(p) as Array<[Exclude<keyof IssuePatch, 'position'>, unknown]>) {
    if (value === undefined || field === 'stateId') continue
    const before = field === 'moduleIds' ? curModules : t[field]
    if (sameValue(before, value)) continue
    ;(next as unknown as Record<string, unknown>)[field] = value
    if (field === 'moduleIds') next.moduleId = (value as string[])[0] ?? null
    activity.push({ id: nid('a'), actor, kind: 'updated', field: FIELD_NAME[field] ?? field, from: showValue(s, t, field, before), to: showValue(s, t, field, value), at })
  }
  if (!activity.length && (sortKey === undefined || sortKey === issueSortKey(t))) return null
  if (sortKey !== undefined) next.sortKey = sortKey
  if (p.status) next.stateId = p.stateId as string
  if (p.status && p.status !== 'blocked') {
    next.blockedBySpecId = null // §20.2: engelden çıkışta engel kaydı temizlenir
    next.blockedPrevStatus = null
  }
  next.updatedAt = at
  next.activity = [...t.activity, ...activity]
  return next
}

/* ---------- kimlik, yetki ve denetim ---------- */

export { CEO, actorOf }

/** Ajanın yapabildiği eylemler: yetki matrisinden türetilir (`packages/domain/src/authz.ts`). Listede olmayan her eylem ajan için reddedilir. */
export const AGENT_ACTIONS: ReadonlySet<string> = DOMAIN_AGENT_ACTIONS

/** Domain portları: saat ve kimlik üretici. */
const clock: Clock = { nowIso }
const ids: IdGen = { next: (prefix = 'x') => nid(prefix) }

/** Denetim kaydına ekler (yalnız ekleme). Olay domain'de üretilir (`buildAuditRecord`), arayüz biçimine çevrilir. */
function log(p: Principal, action: string, recordType: string, recordId: string, result: AuditResult, summary: string, before: string | null = null, after: string | null = null) {
  const rec = buildAuditRecord({ principal: p, via: 'rest', action, recordType, recordId, result: result === 'başarılı' ? 'ok' : 'denied', reason: result === 'başarılı' ? null : summary, before, after, summary }, clock, ids)
  const e: AuditEvent = toMockAuditEvent(rec)
  useStore.setState((s) => ({ audit: [...s.audit, e] }))
}

const ok = (p: Principal, action: string, recordType: string, recordId: string, summary: string, before: string | null = null, after: string | null = null) => log(p, action, recordType, recordId, 'başarılı', summary, before, after)

/** Reddedilen eylem: denetim kaydı ("reddedildi") + hata flag'i. */
/** spec-0043: çiftte ters yönde bağımlılık ya da zincirde döngü. */
export function dependencyRefusal(all: Issue[], a: Issue, b: Issue, type: RelationType) {
  if (a.id === b.id || (type !== 'blocks' && type !== 'blocked_by')) return null
  const pair = planDependencyPair(a, b.id, type)
  if (!pair.ok) return pair
  const [dependent, on] = type === 'blocked_by' ? [a, b] : [b, a]
  const seen = new Set<string>()
  const queue = [on.id]
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    if (next === dependent.id) return cycleInDependency()
    if (seen.has(next)) continue
    seen.add(next)
    queue.push(...(all.find((x) => x.id === next)?.relations.filter((r) => r.type === 'blocked_by').map((r) => r.issueId) ?? []))
  }
  return null
}

function deny(p: Principal, action: string, recordType: string, recordId: string, reason: string): false {
  quietDeny(p, action, recordType, recordId, reason)
  pushFlag({ channel: 'hata', title: 'İşlem reddedildi', description: reason })
  return false
}

/** Yalnız denetime yazar: hatayı ekran satır içinde gösterir (http kipiyle aynı). */
function quietDeny(p: Principal, action: string, recordType: string, recordId: string, reason: string): false {
  log(p, action, recordType, recordId, 'reddedildi', reason)
  return false
}

/**
 * K-1: yetkiyi domain matrisine sorar. İzin yoksa reddeder ve null döner.
 * Mock'ta passkey doğrulaması simüle edilir (`assertion: true`); sunucuda gerçek WebAuthn assertion gerekir.
 */
function guard(as: Principal | undefined, action: string, recordType: string, recordId: string, ctx: AuthzContext = {}): Principal | null {
  const p = as ?? CEO
  const r = authorize(p, action, { assertion: true, ...ctx })
  if (!r.ok) {
    deny(p, action, recordType, recordId, r.reason)
    return null
  }
  return p
}

const bump = (version: string): string => {
  const parts = version.split('.')
  const last = Number(parts[parts.length - 1])
  return Number.isFinite(last) ? [...parts.slice(0, -1), String(last + 1)].join('.') : `${version}.1`
}

/** Kural dünyası: domain kuralları yalnız bu dilimi okur. */
const worldOf = (s: Pick<MockData, 'specs' | 'issues' | 'approvals'>) => ({ specs: s.specs, issues: s.issues, approvals: s.approvals })

/** Yamadaki hedef durumu (status ya da stateId) çözer. */
const patchTarget = (s: MockData, t: Issue, patch: IssuePatch): IssueStatus | undefined =>
  patch.status ?? (patch.stateId ? s.issueStates.find((x) => x.id === patch.stateId && x.projectId === t.projectId)?.slug : undefined)

const reasonOf = (r: Result): string | null => (r.ok ? null : r.reason)

/** Oluşturma eylemleri için ortak doğrulama (K-13): proje var, ad/başlık dolu. Hata iletisi ya da null. */
const invalidCreate = (s: MockData, projectId: string, title: string | undefined, what = 'Başlık'): string | null => reasonOf(firstDeny(checkProject(s.projects, projectId), checkTitle(title, what)))
const invalidRange = (start: string, end: string): string | null => reasonOf(checkRange(start, end))
function refuseCreate(p: Principal, action: string, recordType: string, recordId: string, reason: string): null {
  deny(p, action, recordType, recordId, reason)
  return null
}

/** Spec için bekleyen imza onayı açar (§20.1: `awaiting_signature`'a her girişte bir onay). */
function signApproval(s: Pick<MockData, 'approvals'>, sp: Spec, version: string, at: string, requestedBy: string): Approval {
  const n = Math.max(0, ...s.approvals.map((a) => keyNumber(a.key))) + 1
  return {
    id: `ap-${n}`, key: `ONY-${n}`, title: `${sp.key} v${version} imzanızı bekliyor`, status: 'pending', projectId: sp.projectId, phaseId: sp.phaseId, visibility: 'internal', links: { from: [sp.id], to: [] }, createdAt: at, updatedAt: at,
    type: 'imza', action: `${sp.key} v${version} sürümünü imzala`, impact: 'Bağlı işler Yapılacak durumuna geçer.', reversible: true, evidence: [], requestedBy, specId: sp.id, decision: null,
  }
}

const REPO_URL = /^(https:\/\/|ssh:\/\/|git@)\S+$/

const activitySummary = (acts: IssueActivity[]) => acts.map((a) => `${a.field ?? a.kind}: ${a.from ?? '—'} → ${a.to ?? '—'}`).join('; ')

export const useStore = create<MockStore>()((set, get) => ({
  ...seed(loadPrefs()),
  // spec-0044: örnek kuyruk satırı yalnız ilk durumda; `resetMock` boş kayda döner.
  audit: [{ id: 'a-queued', at: '2026-11-03T09:12:00.000Z', actor: 'qa-engineer', action: 'addComment', recordType: 'question', recordId: 's-13', summary: 'Yorum eklendi', before: null, after: null, result: 'başarılı', queuedAt: '2026-11-02T18:40:00.000Z' }],
  scope: [],
  activeProjectId: 'sr',
  customerView: false,
  typing: null,

  setActiveProject: (activeProjectId) => set({ activeProjectId }),
  setScope: (ids) => {
    // http modunda projeler sunucudandır (bu store'un örnek verisi değil): kimlikleri doğrulamak kapsam seçicinin (`useScopeSync`) işidir.
    const http = import.meta.env.VITE_DATA_SOURCE === 'http'
    const known = (id: string) => get().projects.some((p) => p.id === id)
    const valid = [...new Set(ids)].filter((id) => http || known(id))
    set(valid.length === 1 && known(valid[0]!) ? { scope: valid, activeProjectId: valid[0] } : { scope: valid })
  },
  setCustomerView: (customerView) => set({ customerView }),

  answerQuestion: (id, input, as) => {
    const p = guard(as, 'answerQuestion', 'question', id)
    if (!p) return
    const q = get().questions.find((x) => x.id === id)
    const chk = canAnswer(q, input, p)
    if (!chk.ok || !q) {
      deny(p, 'answerQuestion', 'question', id, chk.ok ? 'Soru bulunamadı.' : chk.reason) // SP-1: sessiz dönüş yok
      return
    }
    const at = nowIso()
    set((s) => ({
      questions: s.questions.map((x) =>
        x.id === id ? { ...x, status: 'answered', updatedAt: at, answer: { optionId: input.optionId, custom: input.custom, comment: input.comment ?? '', by: 'ceo', at } } : x,
      ),
      notifications: [
        mk({ kind: 'bildirim', title: `${q.key} cevaplandı`, meta: `ceo · ${projectName(s, q.projectId)}`, projectId: q.projectId, to: `/p/${q.projectId}/sorular/${q.id}`, recordId: q.id, tone: 'success' }),
        ...s.notifications.map((n) => (n.recordId === id && n.kind === 'soru' ? { ...n, read: true } : n)),
      ],
    }))
    ok(p, 'answerQuestion', 'question', id, `${q.key} cevaplandı`, q.status, 'answered')
    pushFlag({ channel: 'basari', title: `${q.key} cevaplandı`, description: `${q.askedBy} bilgilendirildi.` })
  },

  answerTypedQuestion: (id, input, as) => {
    const p = guard(as, 'answerQuestion', 'question', id)
    if (!p) return false
    const q = get().questions.find((x) => x.id === id)
    const chk = canAnswerTyped(q, input.value, p)
    if (!chk.ok || !q) return deny(p, 'answerQuestion', 'question', id, chk.ok ? 'Soru bulunamadı.' : chk.reason)
    const at = nowIso()
    set((s) => ({
      questions: s.questions.map((x) =>
        x.id === id ? { ...x, status: 'answered', updatedAt: at, draft: null, answer: { optionId: null, custom: summarizeTyped(input.value, q.options, q.typeSpec), comment: input.comment ?? '', by: 'ceo', at, value: input.value } } : x,
      ),
      notifications: [
        mk({ kind: 'bildirim', title: `${q.key} cevaplandı`, meta: `ceo · ${projectName(s, q.projectId)}`, projectId: q.projectId, to: `/p/${q.projectId}/sorular/${q.id}`, recordId: q.id, tone: 'success' }),
        ...s.notifications.map((n) => (n.recordId === id && n.kind === 'soru' ? { ...n, read: true } : n)),
      ],
    }))
    ok(p, 'answerQuestion', 'question', id, `${q.key} cevaplandı`, q.status, 'answered')
    pushFlag({ channel: 'basari', title: `${q.key} cevaplandı`, description: `${q.askedBy} bilgilendirildi.` })
    return true
  },

  saveQuestionDraft: (id, input, as) => {
    const p = guard(as, 'saveQuestionDraft', 'question', id)
    if (!p) return false
    const q = get().questions.find((x) => x.id === id)
    const chk = canSaveDraft(q, input.value, p)
    if (!chk.ok || !q) return deny(p, 'saveQuestionDraft', 'question', id, chk.ok ? 'Soru bulunamadı.' : chk.reason)
    const draft = input.value === null && !(input.comment ?? '').trim() ? null : { value: input.value, comment: input.comment ?? '', at: nowIso() }
    set((s) => ({ questions: s.questions.map((x) => (x.id === id ? { ...x, draft } : x)) }))
    return true
  },

  reportQuestionChange: (id, summary, changes, as) => {
    const p = guard(as ?? mockAgent('business-analyst'), 'reportChangeFromAnswer', 'question', id)
    if (!p) return false
    const q = get().questions.find((x) => x.id === id)
    const chk = canReportChange(q, summary, p)
    if (!chk.ok || !q) return deny(p, 'reportChangeFromAnswer', 'question', id, chk.ok ? 'Soru bulunamadı.' : chk.reason)
    const at = nowIso()
    const report = { id: nid('qc'), by: actorOf(p), at, summary: summary.trim(), changes: changes ?? [] }
    set((s) => ({
      questions: s.questions.map((x) => (x.id === id ? { ...x, updatedAt: at, changeReports: [...(x.changeReports ?? []), report] } : x)),
      notifications: [mk({ kind: 'bildirim', title: `${q.key} · cevabınla değiştirdim`, meta: `${actorOf(p)} · ${projectName(s, q.projectId)}`, projectId: q.projectId, to: `/p/${q.projectId}/sorular/${q.id}`, recordId: q.id, tone: 'teal' }), ...s.notifications],
    }))
    ok(p, 'reportChangeFromAnswer', 'question', id, `${q.key} cevabından doğan değişiklik bildirildi`)
    return true
  },

  requestClarification: (id, text, as) => {
    const p = guard(as, 'requestClarification', 'question', id)
    if (!p) return false
    const q = get().questions.find((x) => x.id === id)
    const chk = canRequestClarification(q, text, p)
    if (!chk.ok || !q) return deny(p, 'requestClarification', 'question', id, chk.ok ? 'Soru bulunamadı.' : chk.reason)
    const at = nowIso()
    const c = { id: nid('c'), author: 'ceo', text: text.trim(), at, visibility: 'internal' as const }
    set((s) => ({
      questions: s.questions.map((x) => (x.id === id ? { ...x, status: 'clarification_requested', updatedAt: at, comments: [...x.comments, c] } : x)),
      notifications: s.notifications.map((n) => (n.recordId === id && n.kind === 'soru' ? { ...n, read: true } : n)),
    }))
    ok(p, 'requestClarification', 'question', id, `${q.key} için netleştirme istendi`, q.status, 'clarification_requested')
    return true
  },

  replyToQuestion: (id, text, revise, as) => {
    const p = guard(as ?? mockAgent('business-analyst'), 'replyToQuestion', 'question', id)
    if (!p) return false
    const q = get().questions.find((x) => x.id === id)
    const chk = canReplyToQuestion(q, text, p)
    if (!chk.ok || !q) return deny(p, 'replyToQuestion', 'question', id, chk.ok ? 'Soru bulunamadı.' : chk.reason)
    const at = nowIso()
    const c = { id: nid('c'), author: actorOf(p), text: text.trim(), at, visibility: 'internal' as const }
    set((s) => ({
      questions: s.questions.map((x) =>
        x.id === id
          ? {
              ...x,
              status: 'open',
              updatedAt: at,
              comments: [...x.comments, c],
              ...(revise?.options ? { options: revise.options.map((o, i) => ({ id: `${x.id}-o${Date.now()}${i}`, label: o.label, pros: o.pros ?? '', cons: o.cons ?? '' })), recommendedOptionId: null } : {}),
              ...(revise?.recommendation !== undefined ? { recommendation: revise.recommendation } : {}),
            }
          : x,
      ),
      notifications: [mk({ kind: 'soru', title: `${q.key} · netleştirme yanıtı`, meta: `${actorOf(p)} · ${projectName(s, q.projectId)}`, projectId: q.projectId, to: `/p/${q.projectId}/sorular/${q.id}`, recordId: q.id, tone: 'teal' }), ...s.notifications],
    }))
    ok(p, 'replyToQuestion', 'question', id, `${q.key} netleştirmesi yanıtlandı`, 'clarification_requested', 'open')
    eventFlag('Yeni soru', { channel: 'soru', title: `${q.key} · ${q.title}`, description: 'Cevap bekliyor.' })
    return true
  },

  signSpec: (id, as) => {
    const refuse = (p: Principal, reason: string): SignResult => {
      deny(p, 'signSpec', 'spec', id, reason)
      return { ok: false, reason }
    }
    const p = as ?? CEO
    const az = authorize(p, 'signSpec', { assertion: true })
    if (!az.ok) return refuse(p, az.reason)
    const sp = get().specs.find((x) => x.id === id)
    if (!sp) return refuse(p, 'Spec bulunamadı.')
    const chk = canSign(sp, p, { assertion: true })
    if (!chk.ok) return refuse(p, chk.reason)
    const at = nowIso()
    // K-5 + SP-9: yalnız bu spec yüzünden engelli işler önceki durumuna döner (plan domain'de).
    const plan = planSign(sp, get(), at)
    set((s) => ({
      specs: s.specs.map((x) => (x.id === id ? { ...x, status: 'signed', updatedAt: at, signature: plan.signature } : x)),
      approvals: s.approvals.map((a) => (plan.approveApprovalIds.includes(a.id) ? { ...a, status: 'approved', updatedAt: at, decision: { by: 'ceo', at, note: '' } } : a)),
      issues: s.issues.map((t) => {
        const step = plan.issues.find((x) => x.id === t.id)
        if (!step) return t
        if (step.to === null) return { ...t, blockedBySpecId: step.blockedBySpecId, blockedPrevStatus: step.blockedPrevStatus, updatedAt: at }
        return { ...t, status: step.to, stateId: `${t.projectId}-${step.to}`, blockedBySpecId: null, blockedPrevStatus: null, updatedAt: at, activity: [...t.activity, stateActivity(s, t, step.to, at, 'ceo')] }
      }),
      expectations: closeExpectations(s.expectations, plan.unblocked, `${sp.key} imzası engeli kaldırdı.`, at),
      notifications: [
        ...s.issues.filter((t) => plan.unblocked.includes(t.id)).map((t) => mk({ kind: 'bildirim', title: `${t.key} durumu değişti`, meta: `ceo · ${projectName(s, t.projectId)}`, projectId: t.projectId, to: `/isler/${t.id}`, recordId: t.id, tone: 'info' })),
        mk({ kind: 'bildirim', title: `İmzalandı · ${sp.key} v${sp.version}`, meta: `ceo · ${projectName(s, sp.projectId)}`, projectId: sp.projectId, to: `/p/${sp.projectId}/specler/${sp.id}`, recordId: sp.id, tone: 'success' }),
        ...s.notifications.map((n) => (n.recordId && s.approvals.some((a) => a.id === n.recordId && a.specId === id) ? { ...n, read: true } : n)),
      ],
    }))
    ok(p, 'signSpec', 'spec', id, `${sp.key} v${sp.version} imzalandı; ${plan.unblocked.length} iş açıldı`, 'awaiting_signature', 'signed')
    pushFlag({ channel: 'basari', title: `İmzalandı · ${sp.key} v${sp.version}`, description: `${plan.unblocked.length} görev başlatılabilir.` })
    return { ok: true, unblocked: plan.unblocked }
  },

  reviseSpec: (id, body, note, as) => {
    const p = guard(as, 'reviseSpec', 'spec', id)
    if (!p) return false
    const sp = get().specs.find((x) => x.id === id)
    if (!sp) return deny(p, 'reviseSpec', 'spec', id, 'Spec bulunamadı.')
    const at = nowIso()
    const plan = planRevise(sp, { body, note }, p, get(), at)
    if (!plan.ok) return deny(p, 'reviseSpec', 'spec', id, plan.reason)
    const version = bump(sp.version)
    const wasSigned = plan.signatureRevoked
    set((s) => {
      const blockIds = plan.reblock.map((x) => x.id)
      const closed = s.approvals.map((a) => (plan.closeApprovalIds.includes(a.id) ? { ...a, status: 'rejected' as const, updatedAt: at, decision: { by: 'ceo' as const, at, note: 'superseded_by_version' } } : a))
      const approvals = plan.openApproval ? [signApproval(s, sp, version, at, actorOf(p)), ...closed] : closed
      return {
        specs: s.specs.map((x) =>
          x.id === id
            ? {
                ...x,
                body: plan.body,
                version,
                // Yeni metni kapılar görmedi: sonuçlar sıfırlanır (na kalır); imza kapılar geçince açılır.
                status: plan.status,
                gates: plan.gates,
                updatedAt: at,
                signature: null,
                signatureHistory: plan.revokedSignature ? [...x.signatureHistory, plan.revokedSignature] : x.signatureHistory,
                versions: [{ version, at, summary: plan.note }, ...x.versions],
                authorTokenId: plan.authorTokenId,
                gateTokens: {},
              }
            : x,
        ),
        issues: s.issues.map((t) => {
          const b = plan.reblock.find((x) => x.id === t.id)
          return b && blockIds.includes(t.id) ? { ...t, status: 'blocked' as const, stateId: `${t.projectId}-blocked`, blockedBySpecId: id, blockedPrevStatus: b.prev, updatedAt: at, activity: [...t.activity, stateActivity(s, t, 'blocked', at, actorOf(p))] } : t
        }),
        approvals,
        notifications: [mk({ kind: 'bildirim', title: `${sp.key} v${version} hazırlandı${wasSigned ? ' · imza düştü' : ''}`, meta: `${actorOf(p)} · ${projectName(s, sp.projectId)}`, projectId: sp.projectId, to: `/p/${sp.projectId}/specler/${sp.id}`, recordId: sp.id, tone: 'warning' }), ...s.notifications],
      }
    })
    ok(p, 'reviseSpec', 'spec', id, `${sp.key} v${version}: ${plan.note}${wasSigned ? ' (imza düştü)' : ''}${plan.doneIssuesUnaffected.length ? ` · doneIssuesUnaffected: ${plan.doneIssuesUnaffected.join(',')}` : ''}`, `v${sp.version} ${sp.status}`, `v${version} ${plan.status}`)
    pushFlag({ channel: 'bildirim', title: `${sp.key} v${version}`, description: wasSigned ? 'İmza düştü; yeniden imza gerekiyor.' : 'Yeni sürüm hazır.' })
    return true
  },

  submitSpec: (id, as) => {
    const p = guard(as, 'submitSpec', 'spec', id)
    if (!p) return false
    const sp = get().specs.find((x) => x.id === id)
    if (!sp) return deny(p, 'submitSpec', 'spec', id, 'Spec bulunamadı.')
    const plan = planSubmit(sp, p)
    if (!plan.ok) return deny(p, 'submitSpec', 'spec', id, plan.reason)
    const at = nowIso()
    set((s) => ({
      specs: s.specs.map((x) => (x.id === id ? { ...x, status: plan.status, updatedAt: at } : x)),
      approvals: plan.openApproval ? [signApproval(s, sp, sp.version, at, actorOf(p)), ...s.approvals] : s.approvals,
      notifications: [mk({ kind: 'bildirim', title: plan.openApproval ? `${sp.key} v${sp.version} imzanızı bekliyor` : `${sp.key} incelemede`, meta: `${actorOf(p)} · ${projectName(s, sp.projectId)}`, projectId: sp.projectId, to: `/p/${sp.projectId}/specler/${sp.id}`, recordId: sp.id, tone: 'info' }), ...s.notifications],
    }))
    ok(p, 'submitSpec', 'spec', id, `${sp.key} gönderildi`, sp.status, plan.status)
    return true
  },

  passGate: (id, gate, result, findings = [], as) => {
    const p = guard(as, 'passGate', 'spec', id, { gate })
    if (!p) return false
    const sp = get().specs.find((x) => x.id === id)
    if (!sp) return deny(p, 'passGate', 'spec', id, 'Spec bulunamadı.')
    const plan = planGate(sp, { gate, result, findings }, p, ids)
    if (!plan.ok) return deny(p, 'passGate', 'spec', id, plan.reason)
    const at = nowIso()
    set((s) => ({
      specs: s.specs.map((x) => (x.id === id ? { ...x, gates: plan.gates, findings: plan.findings, status: plan.status, updatedAt: at, gateTokens: { ...x.gateTokens, ...(plan.gateToken ? { [gate]: plan.gateToken } : {}) } } : x)),
      approvals: plan.complete ? [signApproval(s, sp, sp.version, at, actorOf(p)), ...s.approvals] : s.approvals,
      notifications: plan.complete ? [mk({ kind: 'bildirim', title: `${sp.key} v${sp.version} imzanızı bekliyor`, meta: `${actorOf(p)} · ${projectName(s, sp.projectId)}`, projectId: sp.projectId, to: `/p/${sp.projectId}/specler/${sp.id}`, recordId: sp.id, tone: 'info' }), ...s.notifications] : s.notifications,
    }))
    ok(p, 'passGate', 'spec', id, `${sp.key} ${gate}: ${result}${plan.complete ? ' (tüm kapılar geçti, imza bekliyor)' : ''}`, plan.previous, result)
    return true
  },

  createSpecFromDecision: (decisionId, input = {}, as) => {
    const p = guard(as, 'createSpecFromDecision', 'decision', decisionId)
    if (!p) return null
    const s0 = get()
    const d = s0.decisions.find((x) => x.id === decisionId)
    if (!d) return null
    const at = nowIso()
    const n = Math.max(0, ...s0.specs.map((x) => keyNumber(x.key))) + 1
    const built = buildSpecFromDecision(d, input, p, n, at)
    if (!built.ok) {
      deny(p, 'createSpecFromDecision', 'decision', decisionId, built.reason)
      return null
    }
    const spec = built.spec
    set((st) => ({
      specs: [spec, ...st.specs],
      decisions: st.decisions.map((x) => (x.id === d.id ? { ...x, updatedAt: at, links: { ...x.links, to: [...x.links.to, spec.key] } } : x)),
      notifications: [mk({ kind: 'bildirim', title: `${spec.key} taslağı açıldı`, meta: `${actorOf(p)} · ${d.key}`, projectId: d.projectId, to: `/p/${d.projectId}/specler/${spec.key}`, recordId: spec.key, tone: 'info' }), ...st.notifications],
    }))
    ok(p, 'createSpecFromDecision', 'spec', spec.key, `${d.key} -> ${spec.key}`, null, 'draft')
    return spec.key
  },

  requestSpecChange: (id, reason, as) => {
    const p = guard(as, 'requestSpecChange', 'spec', id)
    if (!p) return false
    const sp = get().specs.find((x) => x.id === id)
    if (!sp) return deny(p, 'requestSpecChange', 'spec', id, 'Spec bulunamadı.') // SP-1: sessiz dönüş yok
    const plan = planRequestChange(sp, reason, p, get().approvals)
    if (!plan.ok) return deny(p, 'requestSpecChange', 'spec', id, plan.reason)
    const at = nowIso()
    set((s) => ({
      specs: s.specs.map((x) => (x.id === id ? { ...x, status: 'changes_requested', updatedAt: at, comments: [...x.comments, { id: nid('c'), author: 'ceo', text: plan.note, at }] } : x)),
      approvals: s.approvals.map((a) => (plan.rejectApprovalIds.includes(a.id) ? { ...a, status: 'rejected', updatedAt: at, decision: { by: 'ceo', at, note: plan.note } } : a)),
      notifications: [
        mk({ kind: 'bildirim', title: `Değişiklik istendi · ${sp.key}`, meta: `ceo · ${projectName(s, sp.projectId)}`, projectId: sp.projectId, to: `/p/${sp.projectId}/specler/${sp.id}`, recordId: sp.id, tone: 'warning' }),
        ...s.notifications.map((n) => (n.recordId && s.approvals.some((a) => a.id === n.recordId && a.specId === id) ? { ...n, read: true } : n)),
      ],
    }))
    ok(p, 'requestSpecChange', 'spec', id, `${sp.key}: ${plan.note}`, sp.status, 'changes_requested')
    pushFlag({ channel: 'bildirim', title: `Değişiklik istendi · ${sp.key}`, description: 'business-analyst yeni sürümü hazırlayacak.' })
    return true
  },

  rejectSpec: (id, reason, as) => {
    const p = guard(as, 'rejectSpec', 'spec', id)
    if (!p) return false
    const sp = get().specs.find((x) => x.id === id)
    if (!sp) return deny(p, 'rejectSpec', 'spec', id, 'Spec bulunamadı.')
    const plan = planReject(sp, reason, p, get().approvals)
    if (!plan.ok) return deny(p, 'rejectSpec', 'spec', id, plan.reason)
    const at = nowIso()
    set((s) => ({
      specs: s.specs.map((x) => (x.id === id ? { ...x, status: 'rejected', updatedAt: at, comments: [...x.comments, { id: nid('c'), author: 'ceo', text: plan.note, at }] } : x)),
      approvals: s.approvals.map((a) => (plan.rejectApprovalIds.includes(a.id) ? { ...a, status: 'rejected', updatedAt: at, decision: { by: 'ceo', at, note: plan.note } } : a)),
      notifications: [
        mk({ kind: 'bildirim', title: `Reddedildi · ${sp.key}`, meta: `ceo · ${projectName(s, sp.projectId)}`, projectId: sp.projectId, to: `/p/${sp.projectId}/specler/${sp.id}`, recordId: sp.id, tone: 'danger' }),
        ...s.notifications.map((n) => (n.recordId && s.approvals.some((a) => a.id === n.recordId && a.specId === id) ? { ...n, read: true } : n)),
      ],
    }))
    ok(p, 'rejectSpec', 'spec', id, `${sp.key}: ${plan.note}`, sp.status, 'rejected')
    pushFlag({ channel: 'bildirim', title: `Reddedildi · ${sp.key}` })
    return true
  },

  decideApproval: (id, decision, note = '', as) => {
    const p = guard(as, 'decideApproval', 'approval', id)
    if (!p) return false
    const ap = get().approvals.find((x) => x.id === id)
    if (!ap) return deny(p, 'decideApproval', 'approval', id, 'Onay bulunamadı.')
    const route = routeApproval(ap, get().specs.find((x) => x.id === ap.specId), decision, note, p, true)
    if (!route.ok) return deny(p, 'decideApproval', 'approval', id, route.reason)
    // İmza onayı spec kurallarına bağlıdır: onay = signSpec (K-4), ret = requestSpecChange (K-9; kalıcı ret ayrı eylemdir).
    if (route.route === 'sign') return get().signSpec(route.spec.id, p).ok
    if (route.route === 'request_change') return get().requestSpecChange(route.spec.id, route.reason, p)
    const reason = route.reason
    const at = nowIso()
    set((s) => ({
      approvals: s.approvals.map((x) => (x.id === id ? { ...x, status: decision, updatedAt: at, decision: { by: 'ceo', at, note: reason } } : x)),
      notifications: [
        mk({ kind: 'bildirim', title: `${decision === 'approved' ? 'Onaylandı' : 'Reddedildi'} · ${ap.title}`, meta: `ceo · ${projectName(s, ap.projectId)}`, projectId: ap.projectId, to: '/onaylar', recordId: id, tone: decision === 'approved' ? 'success' : 'danger' }),
        ...s.notifications.map((n) => (n.recordId === id && n.kind === 'onay' ? { ...n, read: true } : n)),
      ],
    }))
    ok(p, 'decideApproval', 'approval', id, `${ap.title}${reason ? `: ${reason}` : ''}`, 'pending', decision)
    pushFlag({ channel: decision === 'approved' ? 'basari' : 'bildirim', title: decision === 'approved' ? 'Onaylandı' : 'Reddedildi', description: ap.title })
    return true
  },

  setTaskStatus: (id, status, as) => {
    get().moveIssue(id, status, as)
  },

  setTaskPaused: (id, paused, as) => {
    const p = as ?? CEO
    const t = get().issues.find((x) => x.id === id)
    if (!t || !get().updateIssue(id, { paused }, p)) return
    set((s) => ({ notifications: [mk({ kind: 'bildirim', title: `${paused ? 'Duraklatıldı' : 'Devam ediyor'} · ${t.key}`, meta: `${actorOf(p)} · ${projectName(s, t.projectId)}`, projectId: t.projectId, to: `/isler/${id}`, recordId: id, tone: 'info' }), ...s.notifications] }))
  },

  sendMessage: (projectId, text, as) => {
    const p = guard(as, 'sendMessage', 'chat', projectId)
    if (!p) return
    const clean = text.trim()
    if (!clean) return
    const m = { id: nid('m'), projectId, author: actorOf(p), text: clean, createdAt: nowIso() }
    set((s) => ({ chat: [...s.chat, m] }))
    ok(p, 'sendMessage', 'chat', m.id, `${projectName(get(), projectId)} kanalına mesaj`)
  },

  markNotificationRead: (id) => set((s) => ({ notifications: s.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)) })),
  markAllNotificationsRead: () => set((s) => ({ notifications: s.notifications.map((n) => ({ ...n, read: true })) })),

  createQuickRequest: ({ text, projectId, lane }, as) => {
    const p = guard(as, 'createQuickRequest', 'chat', projectId)
    if (!p) return
    const clean = text.trim()
    if (!clean) return
    const m = { id: nid('m'), projectId, author: 'ceo', text: clean, createdAt: nowIso() }
    set((s) => ({
      chat: [...s.chat, m],
      notifications: [mk({ kind: 'bildirim', title: 'İstek alındı', meta: `business-analyst · ${projectName(s, projectId)} · lane ${lane === 'auto' ? 'otomatik' : lane}`, projectId, to: `/`, recordId: null, tone: 'info' }), ...s.notifications],
    }))
    ok(p, 'createQuickRequest', 'chat', m.id, `Hızlı istek (lane ${lane}): ${clean.slice(0, 60)}`)
    pushFlag({ channel: 'basari', title: 'İstek alındı', description: 'business-analyst ilk soruları hazırlıyor.' })
  },

  addComment: (target, id, text, as) => {
    const p = guard(as, 'addComment', target, id)
    if (!p) return false
    const clean = text.trim()
    if (!clean) return false
    const c = { id: nid('c'), author: actorOf(p), text: clean, at: nowIso() }
    set((s) =>
      target === 'question'
        ? { questions: s.questions.map((q) => (q.id === id ? { ...q, comments: [...q.comments, c] } : q)) }
        : { decisions: s.decisions.map((d) => (d.id === id ? { ...d, comments: [...d.comments, c] } : d)) },
    )
    ok(p, 'addComment', target, id, clean.slice(0, 80))
    return true
  },

  convertQuestionToDecision: (questionId, as) => {
    const p = guard(as, 'convertQuestionToDecision', 'question', questionId)
    if (!p) return null
    const s = get()
    const q = s.questions.find((x) => x.id === questionId)
    if (!q) return null
    const n = Math.max(0, ...s.decisions.map((d) => keyNumber(d.key))) + 1
    const at = nowIso()
    const built = buildDecisionFromQuestion(q, p, n, at)
    if (!built.ok) {
      deny(p, 'convertQuestionToDecision', 'question', questionId, built.reason)
      return null
    }
    const d = built.decision
    const id = d.id
    set((st) => ({
      decisions: [d, ...st.decisions],
      questions: st.questions.map((x) => (x.id === q.id ? { ...x, status: 'decided', decisionId: id, updatedAt: at, links: { ...x.links, to: [...x.links.to, id] } } : x)),
      notifications: [mk({ kind: 'bildirim', title: `${d.key} karar önerisi olarak işlendi`, meta: `ceo · ${q.key}`, projectId: q.projectId, to: `/p/${q.projectId}/kararlar/${id}`, recordId: id, tone: 'info' }), ...st.notifications],
    }))
    ok(p, 'convertQuestionToDecision', 'decision', id, `${q.key} -> ${d.key} (önerildi)`, 'answered', 'proposed')
    pushFlag({ channel: 'basari', title: `${d.key} önerildi`, description: `${q.key} karara dönüştü; kabul bekliyor.` })
    return id
  },

  acceptDecision: (decisionId, optionId, as) => {
    const p = guard(as, 'acceptDecision', 'decision', decisionId)
    if (!p) return false
    const d = get().decisions.find((x) => x.id === decisionId)
    const chk = canAcceptDecision(d, optionId, p, true)
    if (!chk.ok || !d) return deny(p, 'acceptDecision', 'decision', decisionId, chk.ok ? 'Karar bulunamadı.' : chk.reason) // SP-1
    const at = nowIso()
    set((st) => ({
      decisions: st.decisions.map((x) => (x.id === decisionId ? { ...x, status: 'accepted', chosenOptionId: optionId, updatedAt: at } : x)),
      notifications: [mk({ kind: 'bildirim', title: `${d.key} kabul edildi`, meta: 'ceo', projectId: d.projectId, to: `/p/${d.projectId}/kararlar/${d.id}`, recordId: d.id, tone: 'success' }), ...st.notifications],
    }))
    ok(p, 'acceptDecision', 'decision', decisionId, `${d.key} kabul edildi (${optionId})`, 'proposed', 'accepted')
    pushFlag({ channel: 'basari', title: `${d.key} kabul edildi` })
    return true
  },

  supersedeDecision: (decisionId, input, as) => {
    const p = guard(as, 'supersedeDecision', 'decision', decisionId)
    if (!p) return null
    const s = get()
    const old = s.decisions.find((x) => x.id === decisionId)
    const title = input.title.trim()
    const chk = canSupersede(old, input, p, true)
    if (!chk.ok || !old) {
      deny(p, 'supersedeDecision', 'decision', decisionId, chk.ok ? 'Karar bulunamadı.' : chk.reason)
      return null
    }
    const n = Math.max(0, ...s.decisions.map((d) => keyNumber(d.key))) + 1
    const id = `adr-${n}`
    const at = nowIso()
    const next: Decision = {
      ...old,
      id,
      key: `ADR-${n}`,
      title,
      status: 'proposed',
      links: { from: [old.id], to: [] },
      createdAt: at,
      updatedAt: at,
      chosenOptionId: null,
      supersededBy: null,
      sourceQuestionId: null,
      rationale: input.reason.trim(),
      consequences: '',
      comments: [],
    }
    set((st) => ({
      decisions: [next, ...st.decisions.map((x) => (x.id === old.id ? { ...x, status: 'superseded' as const, supersededBy: id, updatedAt: at, links: { ...x.links, to: [...x.links.to, id] } } : x))],
      notifications: [mk({ kind: 'bildirim', title: `${old.key} yerini ${next.key}'e bıraktı`, meta: 'ceo', projectId: old.projectId, to: `/p/${old.projectId}/kararlar/${id}`, recordId: id, tone: 'info' }), ...st.notifications],
    }))
    ok(p, 'supersedeDecision', 'decision', decisionId, `${old.key} yerini ${next.key}'e bıraktı`, old.status, 'superseded')
    pushFlag({ channel: 'basari', title: `${next.key} önerildi`, description: `${old.key} yerini aldı olarak işaretlendi.` })
    return id
  },

  markReportRead: (id, as) => {
    const p = guard(as, 'markReportRead', 'report', id)
    if (!p) return
    const r = get().reports.find((x) => x.id === id)
    if (!r || r.status === 'read') return
    const at = nowIso()
    set((s) => ({
      reports: s.reports.map((x) => (x.id === id ? { ...x, status: 'read' } : x)),
      expectations: closeExpectations(s.expectations, [id], 'Rapor okundu.', at),
    }))
    ok(p, 'markReportRead', 'report', id, `${r.key} okundu`, 'unread', 'read')
  },

  addDoc: (doc, as) => {
    const p = guard(as, 'addDoc', 'doc', doc.id)
    if (!p) return
    set((s) => ({ docs: [doc, ...s.docs] }))
    ok(p, 'addDoc', 'doc', doc.id, `${doc.key} eklendi`)
  },
  updateDoc: (id, patch, as) => {
    const p = guard(as, 'updateDoc', 'doc', id)
    if (!p) return
    const d = get().docs.find((x) => x.id === id)
    if (!d) return
    set((s) => ({ docs: s.docs.map((x) => (x.id === id ? { ...x, ...patch, updatedAt: nowIso() } : x)) }))
    ok(p, 'updateDoc', 'doc', id, `${d.key} güncellendi (${Object.keys(patch).join(', ')})`)
  },

  linkDelivery: (deliveryId, issueIds, as) => {
    const p = guard(as, 'linkDelivery', 'delivery', deliveryId)
    if (!p) return false
    const s = get()
    const dl = s.deliveries.find((x) => x.id === deliveryId)
    const ids = [...new Set(issueIds)].filter((id) => s.issues.some((t) => t.id === id && t.projectId === dl?.projectId))
    if (!dl || !ids.length) return deny(p, 'linkDelivery', 'delivery', deliveryId, 'Teslim ya da aynı projeden iş bulunamadı.')
    const at = nowIso()
    set((st) => ({
      deliveries: st.deliveries.map((x) => (x.id === deliveryId ? { ...x, updatedAt: at, links: { ...x.links, from: [...new Set([...x.links.from, ...ids])] } } : x)),
      issues: st.issues.map((t) => (ids.includes(t.id) ? { ...t, updatedAt: at, links: { ...t.links, to: [...new Set([...t.links.to, deliveryId])] } } : t)),
    }))
    ok(p, 'linkDelivery', 'delivery', deliveryId, `${dl.key} <- ${ids.length} iş`, null, ids.join(', '))
    return true
  },

  createQuestion: ({ projectId, title, body = '', askedBy, messageId }, as) => {
    const p = guard(as, 'createQuestion', 'question', projectId)
    if (!p) return null
    const s = get()
    const bad = invalidCreate(s, projectId, title)
    if (bad) return refuseCreate(p, 'createQuestion', 'question', projectId, bad)
    const asker = askedBy ?? actorOf(p)
    const n = Math.max(0, ...s.questions.map((q) => keyNumber(q.key))) + 1
    const at = nowIso()
    const q: Question = {
      id: `s-${n}`,
      key: `S-${n}`,
      title: title.trim(),
      status: 'open',
      phaseId: s.projects.find((x) => x.id === projectId)?.activePhaseId ?? null,
      projectId,
      visibility: 'internal',
      links: { from: messageId ? [messageId] : [], to: [] },
      createdAt: at,
      updatedAt: at,
      askedBy: asker,
      body,
      options: [],
      recommendedOptionId: null,
      answer: null,
      comments: [],
      roundId: null,
      decisionId: null,
    }
    set((st) => ({
      questions: [q, ...st.questions],
      notifications: [mk({ kind: 'soru', title: `${q.key} · ${q.title}`, meta: `${asker} · ${projectName(st, projectId)}`, projectId, to: `/p/${projectId}/sorular/${q.id}`, recordId: q.id, tone: 'teal' }), ...st.notifications],
      ...messageLinkPatch(st, messageId, 'soru', q.id),
    }))
    ok(p, 'createQuestion', 'question', q.id, `${q.key} açıldı`, null, 'open')
    if (asker !== 'ceo') eventFlag('Yeni soru', { channel: 'soru', title: `${q.key} · ${q.title}`, description: 'Cevap bekliyor.' })
    return q
  },

  createTask: ({ projectId, title, messageId }, as) => {
    const g = guard(as, 'createTask', 'issue', projectId)
    if (!g) return null
    const proj = get().projects.find((p) => p.id === projectId)
    const due = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10)
    const t = get().createIssue({ projectId, title, status: 'todo', startDate: today(), dueDate: due, phaseId: proj?.activePhaseId ?? null, messageId }, g)
    if (!t) return null
    set((st) => messageLinkPatch(st, messageId, 'gorev', t.id))
    return t
  },

  createDoc: ({ projectId, title, body = '', parentId = null, messageId }, as) => {
    const p = guard(as, 'createDoc', 'doc', projectId)
    if (!p) return null
    const s = get()
    const bad = invalidCreate(s, projectId, title)
    if (bad) return refuseCreate(p, 'createDoc', 'doc', projectId, bad)
    let n = s.docs.length + 1
    while (s.docs.some((d) => d.key === `BLG-${n}`)) n++
    const at = nowIso()
    const d: Doc = {
      id: `doc-blg-${n}`,
      key: `BLG-${n}`,
      title: title.trim(),
      status: 'draft',
      phaseId: null,
      projectId,
      visibility: 'internal',
      links: { from: messageId ? [messageId] : [], to: [] },
      createdAt: at,
      updatedAt: at,
      parentId,
      isFolder: false,
      body,
    }
    set((st) => ({ docs: [d, ...st.docs], ...messageLinkPatch(st, messageId, 'belge', d.id) }))
    ok(p, 'createDoc', 'doc', d.id, `${d.key} oluşturuldu`, null, 'draft')
    return d
  },

  markChannelRead: (channelId) =>
    set((s) => {
      const at = nowIso()
      const known = s.channels.some((c) => c.id === channelId)
      return { channels: known ? s.channels.map((c) => (c.id === channelId ? { ...c, lastReadAt: at } : c)) : [...s.channels, { id: channelId, projectId: channelId === GENERAL ? null : channelId, lastReadAt: at }] }
    }),

  scheduleAgentReply: (channelId, text) => {
    const s = get()
    const agent = pickReplyAgent(text, s.chat.filter((m) => m.projectId === channelId), s.agents.map((a) => a.id))
    set({ typing: { channel: channelId, agent } })
    replyTimers.push(
      setTimeout(() => {
        get().sendMessage(channelId, replyText(agent, text.length), mockAgent(agent))
        set({ typing: null })
      }, 1000 + (text.length % 10) * 100),
    )
  },

  addRepository: ({ projectId, url, defaultBranch = 'main' }, as) => {
    const p = guard(as, 'addRepository', 'repository', projectId)
    if (!p) return null
    const clean = url?.trim()
    const branch = defaultBranch.trim()
    const s = get()
    const bad = !s.projects.some((x) => x.id === projectId)
      ? 'Proje bulunamadı (ürün deposu eklenemez; yalnız proje depoları).'
      : !clean || !REPO_URL.test(clean)
        ? 'Geçerli bir depo adresi gerekir (https://, ssh:// ya da git@).'
        : !branch
          ? 'Varsayılan dal boş olamaz.'
          : s.repositories.some((r) => r.kind === 'project' && r.projectId === projectId && r.url === clean)
            ? 'Bu depo projede zaten var.'
            : null
    if (bad) return refuseCreate(p, 'addRepository', 'repository', projectId, bad)
    let n = s.repositories.length + 1
    while (s.repositories.some((r) => r.id === `repo-${projectId}-${n}`)) n++
    const repo: Repository = { id: s.repositories.some((r) => r.id === `repo-${projectId}`) ? `repo-${projectId}-${n}` : `repo-${projectId}`, projectId, kind: 'project', url: clean!, defaultBranch: branch }
    set((st) => ({ repositories: [...st.repositories, repo] }))
    ok(p, 'addRepository', 'repository', repo.id, `${repo.url} eklendi`, null, repo.url)
    return repo
  },

  setProductRepository: (url, as) => {
    const p = guard(as, 'setProductRepository', 'repository', 'product')
    if (!p) return false
    const clean = url?.trim()
    if (!clean || !REPO_URL.test(clean)) return deny(p, 'setProductRepository', 'repository', 'product', 'Geçerli bir depo adresi gerekir (https://, ssh:// ya da git@).')
    const before = get().repositories.find((r) => r.kind === 'product')
    set((st) => ({
      repositories: before ? st.repositories.map((r) => (r === before ? { ...r, url: clean } : r)) : [...st.repositories, { id: 'repo-product', projectId: null, kind: 'product', url: clean, defaultBranch: 'main' }],
    }))
    ok(p, 'setProductRepository', 'repository', before?.id ?? 'repo-product', 'Ürün deposu değişti', before?.url ?? null, clean)
    return true
  },

  linkPullRequest: (issueKey, repoId, number, as) => {
    const p = guard(as, 'linkPullRequest', 'pullRequest', `${repoId}#${number}`)
    if (!p) return false
    const s = get()
    const t = s.issues.find((x) => x.key === issueKey)
    const repo = s.repositories.find((r) => r.id === repoId)
    const pr = s.pullRequests.find((x) => x.repoId === repoId && x.number === number)
    const why = !t
      ? `İş bulunamadı (${issueKey}).`
      : !repo || !pr
        ? `PR bulunamadı (${repoId} #${number}).`
        : repo.kind === 'project' && repo.projectId !== t.projectId
          ? `${repoId} deposu ${t.key} işinin projesine ait değil.`
          : pr.issueKeys.includes(issueKey)
            ? `${issueKey} zaten bu PR'a bağlı.`
            : null
    if (why) return deny(p, 'linkPullRequest', 'pullRequest', `${repoId}#${number}`, why)
    set((st) => ({ pullRequests: st.pullRequests.map((x) => (x === pr ? { ...x, issueKeys: [...x.issueKeys, issueKey] } : x)) }))
    ok(p, 'linkPullRequest', 'pullRequest', `${repoId}#${number}`, `${issueKey} <- PR #${number}`, pr!.issueKeys.join(', ') || null, [...pr!.issueKeys, issueKey].join(', '))
    return true
  },

  setCiStatus: (repoId, number, ciStatus, as) => {
    const p = guard(as, 'setCiStatus', 'pullRequest', `${repoId}#${number}`)
    if (!p) return false
    const pr = get().pullRequests.find((x) => x.repoId === repoId && x.number === number)
    if (!pr) return deny(p, 'setCiStatus', 'pullRequest', `${repoId}#${number}`, `PR bulunamadı (${repoId} #${number}).`)
    if (!['passed', 'failed', 'running', 'none'].includes(ciStatus)) return deny(p, 'setCiStatus', 'pullRequest', `${repoId}#${number}`, `Bilinmeyen CI durumu (${ciStatus}).`)
    if (pr.ciStatus === ciStatus) return false
    set((st) => ({ pullRequests: st.pullRequests.map((x) => (x === pr ? { ...x, ciStatus, updatedAt: nowIso() } : x)) }))
    ok(p, 'setCiStatus', 'pullRequest', `${repoId}#${number}`, `PR #${number} CI`, pr.ciStatus, ciStatus)
    return true
  },

  completeExpectation: (id, note, as) => {
    const p = guard(as, 'completeExpectation', 'expectation', id)
    if (!p) return
    const e = get().expectations.find((x) => x.id === id)
    if (!e || e.status !== 'open') return
    const at = nowIso()
    set((s) => ({ expectations: s.expectations.map((x) => (x.id === id ? { ...x, status: 'done', note: note.trim(), doneAt: at, updatedAt: at } : x)) }))
    ok(p, 'completeExpectation', 'expectation', id, `${e.key} yapıldı${note.trim() ? `: ${note.trim()}` : ''}`, 'open', 'done')
    pushFlag({ channel: 'basari', title: `${e.key} yapıldı`, description: note.trim() || e.title })
  },

  toggleAgentPause: (id, as) => {
    const p = guard(as, 'toggleAgentPause', 'agent', id)
    if (!p) return
    const a = get().agents.find((x) => x.id === id)
    if (!a) return
    set((s) => ({ agents: s.agents.map((x) => (x.id === id ? { ...x, paused: !x.paused } : x)) }))
    ok(p, 'toggleAgentPause', 'agent', id, `${id} ${a.paused ? 'devam' : 'duraklatıldı'}`, String(a.paused), String(!a.paused))
  },
  toggleWorkPackagePause: (id, as) => {
    const p = guard(as, 'toggleWorkPackagePause', 'workPackage', id)
    if (!p) return
    const w = get().workPackages.find((x) => x.id === id)
    if (!w) return
    set((s) => ({ workPackages: s.workPackages.map((x) => (x.id === id ? { ...x, paused: !x.paused, updatedAt: nowIso() } : x)) }))
    ok(p, 'toggleWorkPackagePause', 'workPackage', id, `${id} ${w.paused ? 'devam' : 'duraklatıldı'}`, String(w.paused), String(!w.paused))
  },
  setAutoIntake: (autoIntake, as) => {
    const p = guard(as, 'setAutoIntake', 'work', 'autoIntake')
    if (!p) return
    const before = get().work.autoIntake
    set((s) => ({ work: { ...s.work, autoIntake } }))
    ok(p, 'setAutoIntake', 'work', 'autoIntake', 'Otomatik alım', String(before), String(autoIntake))
  },
  setIntakeRule: (role, on, as) => {
    const p = guard(as, 'setIntakeRule', 'work', role)
    if (!p) return
    set((s) => ({ work: { ...s.work, intake: s.work.intake.map((r) => (r.role === role ? { ...r, enabled: on } : r)) } }))
    ok(p, 'setIntakeRule', 'work', role, `${role} alım kuralı`, String(!on), String(on))
  },
  setJobEnabled: (id, on, as) => {
    const p = guard(as, 'setJobEnabled', 'work', id)
    if (!p) return
    set((s) => ({ work: { ...s.work, jobs: s.work.jobs.map((j) => (j.id === id ? { ...j, enabled: on } : j)) } }))
    ok(p, 'setJobEnabled', 'work', id, `Zamanlanmış iş ${id}`, String(!on), String(on))
  },

  setNotifPrefs: (patch, as) => {
    const p = guard(as, 'setNotifPrefs', 'prefs', 'notif')
    if (!p) return
    const next = { ...get().prefs, ...patch }
    savePrefs(next)
    set({ prefs: next })
    ok(p, 'setNotifPrefs', 'prefs', 'notif', `Bildirim ayarı (${Object.keys(patch).join(', ')})`)
  },

  createIssue: (input, as) => {
    const p = guard(as, 'createIssue', 'issue', input.projectId)
    if (!p) return null
    const s = get()
    const proj = s.projects.find((x) => x.id === input.projectId)
    const sp = input.specRef ? s.specs.find((x) => x.id === input.specRef) : undefined
    const bad = !proj
      ? 'Proje bulunamadı.'
      : (reasonOf(checkTitle(input.title, 'İş başlığı')) ??
        (input.specRef && !sp
          ? `Bağlı spec bulunamadı (${input.specRef}).`
          : input.status && !s.issueStates.some((x) => x.projectId === input.projectId && x.slug === input.status)
            ? `Bilinmeyen durum (${input.status}).`
            : null))
    if (bad) {
      deny(p, 'createIssue', 'issue', input.projectId, bad)
      return null
    }
    const n = Math.max(0, ...s.issues.filter((t) => t.projectId === input.projectId).map((t) => t.sequence)) + 1
    const key = `${proj!.key}-${n}`
    const at = nowIso()
    const status = input.status ?? 'backlog'
    const phaseId = input.phaseId === undefined ? (proj!.activePhaseId ?? null) : input.phaseId
    const refs = [...(input.refs ?? [])]
    const modules0 = planModuleSet([], input.moduleIds ?? (input.moduleId === undefined && phaseId ? [`m-${phaseId}`] : undefined), input.moduleId) ?? []
    if (sp && !refs.some((r) => r.kind === 'spec' && r.id === sp.id)) refs.push({ kind: 'spec', id: sp.id, label: sp.key })
    const t0: Issue = {
      id: key.toLowerCase(),
      key,
      title: input.title.trim(),
      status,
      stateId: `${input.projectId}-${status}`,
      description: input.description ?? '',
      priority: input.priority ?? 'none',
      assignees: input.assignees ?? [],
      labelIds: input.labelIds ?? [],
      cycleId: input.cycleId ?? null,
      moduleId: modules0[0] ?? null,
      moduleIds: modules0,
      estimate: input.estimate ?? 0,
      startDate: input.startDate ?? null,
      dueDate: input.dueDate ?? null,
      parentId: input.parentId ?? null,
      relations: [],
      refs,
      attachments: [],
      comments: [],
      activity: [{ id: nid('a'), actor: actorOf(p), kind: 'created', at }],
      paused: false,
      archived: false,
      sequence: n,
      workPackageId: null,
      specRef: sp ? sp.id : null,
      phaseId,
      projectId: input.projectId,
      visibility: input.visibility ?? 'internal',
      links: { from: [...(input.messageId ? [input.messageId] : []), ...(sp ? [sp.id] : [])], to: [] },
      createdAt: at,
      updatedAt: at,
    }
    // K-2/K-3 (domain): imzasız spec'e bağlı iş başlayamaz; reddedilmez, "Spec/imza bekliyor" doğar ve engel kaydı yazılır.
    const plan = planCreateIssue(t0, status, worldOf(s))
    const t: Issue = { ...t0, status: plan.status, stateId: `${input.projectId}-${plan.status}`, blockedBySpecId: plan.blockedBySpecId, blockedPrevStatus: plan.blockedPrevStatus }
    set((st) => ({
      issues: [...st.issues, t],
      specs: sp ? st.specs.map((x) => (x.id === sp.id ? { ...x, updatedAt: at, links: { ...x.links, to: [...x.links.to, t.id] } } : x)) : st.specs,
    }))
    ok(p, 'createIssue', 'issue', t.id, `${t.key} oluşturuldu${sp ? ` (${sp.key})` : ''}`, null, t.status)
    return t
  },

  updateIssue: (id, patch, as) => {
    const p = guard(as, 'updateIssue', 'issue', id)
    if (!p) return false
    const t = get().issues.find((x) => x.id === id)
    if (!t) return false
    const why = reasonOf(canStart(t, patchTarget(get(), t, patch), worldOf(get())))
    if (why) return deny(p, 'updateIssue', 'issue', id, why)
    const next = applyIssuePatch(get(), t, patch, actorOf(p), nowIso())
    if (!next) return false
    set((s) => ({ issues: s.issues.map((x) => (x.id === id ? next : x)) }))
    const acts = next.activity.slice(t.activity.length)
    ok(p, 'updateIssue', 'issue', id, `${t.key}: ${activitySummary(acts)}`, acts.map((a) => a.from ?? '—').join('; '), acts.map((a) => a.to ?? '—').join('; '))
    return true
  },

  moveIssue: (id, state, as) => {
    const p = guard(as, 'moveIssue', 'issue', id)
    if (!p) return false
    const s = get()
    const t = s.issues.find((x) => x.id === id)
    const target = s.issueStates.find((x) => x.projectId === t?.projectId && (x.id === state || x.slug === state))
    if (!t || !target || t.status === target.slug) return false
    const why = reasonOf(canStart(t, target.slug, worldOf(s)))
    if (why) return deny(p, 'moveIssue', 'issue', id, why)
    const at = nowIso()
    const next = applyIssuePatch(s, t, { status: target.slug }, actorOf(p), at)
    if (!next) return false
    set((st) => ({
      issues: st.issues.map((x) => (x.id === id ? next : x)),
      expectations: t.status === 'blocked' ? closeExpectations(st.expectations, [id], 'Engel kalktı.', at) : st.expectations,
      notifications: [mk({ kind: 'bildirim', title: `${t.key} durumu değişti`, meta: `${actorOf(p)} · ${projectName(st, t.projectId)}`, projectId: t.projectId, to: `/isler/${id}`, recordId: id, tone: 'info' }), ...st.notifications],
    }))
    ok(p, 'moveIssue', 'issue', id, `${t.key}: ${stateName(s, t.projectId, t.status)} → ${stateName(s, t.projectId, target.slug)}`, t.status, target.slug)
    return true
  },

  bulkUpdate: (ids, patch, as) => {
    const p = guard(as, 'bulkUpdate', 'issue', ids.join(','))
    if (!p) return 0
    let n = 0
    for (const id of ids) if (get().updateIssue(id, patch, p)) n++
    return n
  },

  addIssueComment: (id, text, as) => {
    const p = guard(as, 'addIssueComment', 'issue', id)
    if (!p) return false
    const clean = text.trim()
    const t = get().issues.find((x) => x.id === id)
    if (!clean || !t) return false
    const at = nowIso()
    const author = actorOf(p)
    const c = { id: nid('c'), author, text: clean, at }
    set((s) => ({
      issues: s.issues.map((x) => (x.id === id ? { ...x, updatedAt: at, comments: [...x.comments, c], activity: [...x.activity, { id: nid('a'), actor: author, kind: 'comment' as const, at }] } : x)),
    }))
    ok(p, 'addIssueComment', 'issue', id, `${t.key}: ${clean.slice(0, 80)}`)
    return true
  },

  setStateWip: (projectId, stateId, limit, as) => {
    const p = guard(as, 'updateState', 'project', projectId)
    if (!p) return null
    const cur = get().issueStates.find((x) => x.id === stateId && x.projectId === projectId)
    if (!cur) return null
    const next = { ...cur, wipLimit: limit }
    set((s) => ({ issueStates: s.issueStates.map((x) => (x.id === stateId ? next : x)) }))
    return next
  },

  archiveIssue: (id, as) => {
    const p = guard(as, 'archiveIssue', 'issue', id)
    if (!p) return false
    const t = get().issues.find((x) => x.id === id)
    if (!t || t.archived) return false
    const at = nowIso()
    set((s) => ({ issues: s.issues.map((x) => (x.id === id ? { ...x, archived: true, updatedAt: at, activity: [...x.activity, { id: nid('a'), actor: actorOf(p), kind: 'archived' as const, at }] } : x)) }))
    ok(p, 'archiveIssue', 'issue', id, `${t.key} arşivlendi`, 'false', 'true')
    return true
  },

  setIssueParent: (id, parentId, as) => {
    const p = guard(as, 'setIssueParent', 'issue', id)
    if (!p) return false
    const s = get()
    const t = s.issues.find((x) => x.id === id)
    if (!t || t.parentId === parentId) return false
    const plan = planSetParent(t, parentId, worldOf(s))
    if (!plan.ok) return deny(p, 'setIssueParent', 'issue', id, plan.reason)
    const at = nowIso()
    const label = (pid: string | null) => (pid ? (s.issues.find((x) => x.id === pid)?.key ?? pid) : '—')
    set((st) => ({
      issues: st.issues.map((x) =>
        x.id === id
          ? { ...x, parentId, updatedAt: at, ...(plan.block ? { status: 'blocked' as const, stateId: `${x.projectId}-blocked`, ...plan.block } : {}), activity: [...x.activity, { id: nid('a'), actor: actorOf(p), kind: 'updated' as const, field: 'Üst iş', from: label(t.parentId), to: label(parentId), at }] }
          : x,
      ),
    }))
    ok(p, 'setIssueParent', 'issue', id, `${t.key} üst iş`, label(t.parentId), label(parentId))
    return true
  },

  addRelation: (id, type, targetId, as) => {
    const p = guard(as, 'addRelation', 'issue', id)
    if (!p) return false
    const s = get()
    const a = s.issues.find((x) => x.id === id)
    const b = s.issues.find((x) => x.id === targetId)
    if (!a) return false
    const refusal = b && dependencyRefusal(s.issues, a, b, type)
    if (refusal) return quietDeny(p, 'addRelation', 'issue', id, refusal.reason)
    // spec-0043: bağımlılık, çiftteki `relates` / `duplicate` ilişkisinin yerine geçer.
    const replaced = b && (type === 'blocks' || type === 'blocked_by') && a.relations.some((r) => r.issueId === targetId && (r.type === 'relates' || r.type === 'duplicate'))
    const without = (i: Issue, other: string) => (replaced ? i.relations.filter((r) => r.issueId !== other) : i.relations)
    const plan = planRelation({ id: a.id, relations: without(a, targetId) }, b, type)
    if (!plan.ok || !b) return quietDeny(p, 'addRelation', 'issue', id, plan.ok ? 'İlişkili iş bulunamadı.' : plan.reason)
    const inverse = plan.inverse
    const at = nowIso()
    const actor = actorOf(p)
    const act = (to: Issue, ty: RelationType): IssueActivity => ({ id: nid('a'), actor, kind: 'relation', field: ty, to: to.key, at })
    set((st) => ({
      issues: st.issues.map((x) =>
        x.id === id
          ? { ...x, updatedAt: at, relations: [...without(x, targetId), { type, issueId: targetId }], activity: [...x.activity, act(b, type)] }
          : x.id === targetId
            ? { ...x, updatedAt: at, relations: [...without(x, id), { type: inverse, issueId: id }], activity: [...x.activity, act(a, inverse)] }
            : x,
      ),
    }))
    ok(p, 'addRelation', 'issue', id, `${a.key} ${type} ${b.key}`)
    return true
  },

  removeRelation: (id, targetId, as) => {
    const p = guard(as, 'removeRelation', 'issue', id)
    if (!p) return false
    const a = get().issues.find((x) => x.id === id)
    if (!a || !a.relations.some((r) => r.issueId === targetId)) return false
    set((s) => ({
      issues: s.issues.map((x) => (x.id === id ? { ...x, relations: x.relations.filter((r) => r.issueId !== targetId) } : x.id === targetId ? { ...x, relations: x.relations.filter((r) => r.issueId !== id) } : x)),
    }))
    ok(p, 'removeRelation', 'issue', id, `${a.key} ilişki kaldırıldı (${targetId})`)
    return true
  },

  createCycle: ({ projectId, name, start, end, description = '' }, as) => {
    const p = guard(as, 'createCycle', 'cycle', projectId)
    if (!p) return null
    const bad = invalidCreate(get(), projectId, name, 'Ad') ?? invalidRange(start, end)
    if (bad) return refuseCreate(p, 'createCycle', 'cycle', projectId, bad)
    const todayStr = today()
    const c: Cycle = { id: nid(`${projectId}-c`), projectId, name: name.trim(), description, start, end, status: end < todayStr ? 'completed' : start > todayStr ? 'upcoming' : 'active' }
    set((s) => ({ cycles: [...s.cycles, c] }))
    ok(p, 'createCycle', 'cycle', c.id, `Cycle ${c.name}`)
    return c
  },
  updateCycle: (id, patch, as) => {
    const p = guard(as, 'updateCycle', 'cycle', id)
    if (!p) return
    set((s) => ({ cycles: s.cycles.map((c) => (c.id === id ? { ...c, ...patch } : c)) }))
    ok(p, 'updateCycle', 'cycle', id, `Cycle güncellendi (${Object.keys(patch).join(', ')})`)
  },
  deleteCycle: (id, as) => {
    const p = guard(as, 'deleteCycle', 'cycle', id)
    if (!p) return
    set((s) => ({ cycles: s.cycles.filter((c) => c.id !== id), issues: s.issues.map((t) => (t.cycleId === id ? { ...t, cycleId: null } : t)) }))
    ok(p, 'deleteCycle', 'cycle', id, `Cycle silindi`)
  },

  createModule: ({ projectId, name, start, end, description = '', phaseId = null, lead = null }, as) => {
    const p = guard(as, 'createModule', 'module', projectId)
    if (!p) return null
    const bad = invalidCreate(get(), projectId, name, 'Ad') ?? invalidRange(start, end)
    if (bad) return refuseCreate(p, 'createModule', 'module', projectId, bad)
    const m: Module = { id: nid(`${projectId}-m`), projectId, name: name.trim(), description, phaseId, lead, start, end, status: 'planned' }
    set((s) => ({ modules: [...s.modules, m] }))
    ok(p, 'createModule', 'module', m.id, `Modül ${m.name}`)
    return m
  },
  updateModule: (id, patch, as) => {
    const p = guard(as, 'updateModule', 'module', id)
    if (!p) return
    set((s) => ({ modules: s.modules.map((m) => (m.id === id ? { ...m, ...patch } : m)) }))
    ok(p, 'updateModule', 'module', id, `Modül güncellendi (${Object.keys(patch).join(', ')})`)
  },
  deleteModule: (id, as) => {
    const p = guard(as, 'deleteModule', 'module', id)
    if (!p) return
    set((s) => ({ modules: s.modules.filter((m) => m.id !== id), issues: s.issues.map((t) => (modulesOf(t).includes(id) ? withModules(t, modulesOf(t).filter((m) => m !== id)) : t)) }))
    ok(p, 'deleteModule', 'module', id, `Modül silindi`)
  },

  createLabel: ({ projectId, name, color }, as) => {
    const p = guard(as, 'createLabel', 'label', projectId)
    if (!p) return null
    const bad = invalidCreate(get(), projectId, name, 'Ad') ?? (color?.trim() ? null : 'Etiket rengi boş olamaz.')
    if (bad) return refuseCreate(p, 'createLabel', 'label', projectId, bad)
    const l: Label = { id: nid(`${projectId}-l`), projectId, name: name.trim(), color }
    set((s) => ({ labels: [...s.labels, l] }))
    ok(p, 'createLabel', 'label', l.id, `Etiket ${l.name}`)
    return l
  },

  createProject: (input, as) => {
    const p = guard(as, 'createProject', 'project', slugify(input.title))
    if (!p) return null
    const s0 = get()
    const title = input.title.trim()
    const taken = (f: (x: Project) => string, v: string) => s0.projects.some((x) => f(x).toLowerCase() === v.toLowerCase())
    let id = slugify(title)
    for (let n = 2; s0.projects.some((x) => x.id === id); n++) id = `${slugify(title)}-${n}`
    let short = (input.short?.trim() || shortOf(title)).toLocaleUpperCase('tr-TR').slice(0, 3)
    for (let n = 2; taken((x) => x.short, short); n++) short = `${short.slice(0, 2)}${n}`
    const letters = title.replace(/[^A-Za-z]/g, '').toUpperCase()
    let key = `${(letters + 'XXX').slice(0, 3)}`
    for (let n = 2; taken((x) => x.key, key); n++) key = `${key.slice(0, 2)}${n}`
    const at = nowIso()
    const phaseId = `${id}-f1`
    const startDate = input.startDate || today()
    const proj: Project = {
      ...blankProject(id, title),
      key,
      short,
      color: input.color || PROJECT_COLORS[s0.projects.length % PROJECT_COLORS.length],
      logo: isLogoDataUrl(input.logo) ? input.logo : null,
      client: input.client?.trim() ?? '',
      description: input.description?.trim() ?? '',
      status: input.status ?? 'active',
      startDate,
      targetDate: input.targetDate || startDate,
      repo: input.repo?.trim() ?? '',
      agents: input.agents ?? [],
      tags: input.tags ?? [],
      externalLinks: input.externalLinks ?? [],
      activePhaseId: phaseId,
      phaseId,
      createdAt: at,
      updatedAt: at,
    }
    set((s) => ({
      projects: [...s.projects, proj],
      phases: [...s.phases, scaffoldPhase(proj)],
      issueStates: [...s.issueStates, ...scaffoldStates(id)],
      labels: [...s.labels, ...scaffoldLabels(id)],
      channels: [...s.channels, { id, projectId: id, lastReadAt: '' }],
      repositories: proj.repo ? [...s.repositories, { id: `repo-${id}`, projectId: id, kind: 'project', url: proj.repo, defaultBranch: 'main' }] : s.repositories,
    }))
    saveProjects(get().projects)
    ok(p, 'createProject', 'project', id, `Proje ${title} oluşturuldu`)
    return proj
  },
  updateProject: (id, patch, as) => {
    const p = guard(as, 'updateProject', 'project', id)
    if (!p) return
    const { logo, title, ...rest } = patch
    set((s) => ({
      projects: s.projects.map((x) =>
        x.id !== id ? x : { ...x, ...rest, ...(title !== undefined && title.trim() ? { title: title.trim() } : {}), ...(logo === undefined ? {} : { logo: logo === null ? null : isLogoDataUrl(logo) ? logo : x.logo }), updatedAt: nowIso() },
      ),
    }))
    const repoUrl = patch.repo?.trim()
    if (repoUrl) {
      set((s) => {
        const mine = s.repositories.find((r) => r.kind === 'project' && r.projectId === id)
        return { repositories: mine ? s.repositories.map((r) => (r === mine ? { ...r, url: repoUrl } : r)) : [...s.repositories, { id: `repo-${id}`, projectId: id, kind: 'project', url: repoUrl, defaultBranch: 'main' }] }
      })
    }
    saveProjects(get().projects)
    ok(p, 'updateProject', 'project', id, `Proje güncellendi (${Object.keys(patch).join(', ')})`)
  },

  createDiagram: (input, as) => {
    const p = guard(as, 'createDiagram', 'diagram', input.projectId)
    if (!p) return { ok: false, error: 'Bu eylem için yetkiniz yok.' }
    const title = input.title.trim()
    if (!title) return { ok: false, error: 'Diyagram başlığı boş olamaz.' }
    if (!get().projects.some((x) => x.id === input.projectId)) return { ok: false, error: 'Proje bulunamadı.' }
    const parsed = parseMermaid(input.mermaid)
    if (!parsed.ok) return { ok: false, error: parsed.error }
    const at = nowIso()
    const d: Diagram = { id: nid(`${input.projectId}-dg`), projectId: input.projectId, title, visibility: input.visibility ?? 'internal', nodes: parsed.nodes, edges: parsed.edges, mermaid: input.mermaid, steps: [], version: 1, createdAt: at, updatedAt: at }
    set((s) => ({ diagrams: [...s.diagrams, d] }))
    ok(p, 'createDiagram', 'diagram', d.id, `${title} çizildi (${d.nodes.length} düğüm)`, null, 'v1')
    return { ok: true, id: d.id }
  },

  applyMermaid: (diagramId, text, as) => {
    const p = guard(as, 'applyMermaid', 'diagram', diagramId)
    if (!p) return { ok: false, error: 'Bu eylem için yetkiniz yok.' }
    const d = get().diagrams.find((x) => x.id === diagramId)
    if (!d) return { ok: false, error: 'Diyagram bulunamadı.' }
    const parsed = parseMermaid(text, { nodes: d.nodes })
    if (!parsed.ok) return { ok: false, error: parsed.error }
    const alive = new Set(parsed.nodes.map((n) => n.id))
    const aliveEdges = new Set(parsed.edges.map((e) => e.id))
    const steps = d.steps
      .map((st) => ({ ...st, nodes: st.nodes.filter((n) => alive.has(n)), edges: st.edges.filter((e) => aliveEdges.has(e)) }))
      .filter((st) => st.nodes.length > 0)
    const at = nowIso()
    set((s) => ({ diagrams: s.diagrams.map((x) => (x.id === diagramId ? { ...x, nodes: parsed.nodes, edges: parsed.edges, mermaid: text, steps, version: x.version + 1, updatedAt: at } : x)) }))
    ok(p, 'applyMermaid', 'diagram', diagramId, `Mermaid uygulandı (${parsed.nodes.length} düğüm, ${parsed.edges.length} kenar)`, `v${d.version}`, `v${d.version + 1}`)
    return { ok: true }
  },

  createDiagramPin: (diagramId, target, input, as) => {
    const p = guard(as, 'createDiagramPin', 'diagram', diagramId)
    if (!p) return null
    const d = get().diagrams.find((x) => x.id === diagramId)
    if (!d) return null
    const node = target.nodeId ? d.nodes.find((n) => n.id === target.nodeId) : undefined
    const edge = target.edgeId ? d.edges.find((e) => e.id === target.edgeId) : undefined
    if (!!node === !!edge) {
      deny(p, 'createDiagramPin', 'diagram', diagramId, 'İğne için tam olarak bir düğüm ya da kenar seçilmeli.')
      return null
    }
    const title = input.title.trim()
    if (!title) {
      deny(p, 'createDiagramPin', 'diagram', diagramId, 'İğneli sorunun başlığı boş olamaz.')
      return null
    }
    const where = node ? node.label : `${d.nodes.find((n) => n.id === edge!.source)?.label ?? edge!.source} → ${d.nodes.find((n) => n.id === edge!.target)?.label ?? edge!.target}`
    const q = get().createQuestion({ projectId: d.projectId, title, body: input.body?.trim() || `Diyagram: ${d.title} › ${where}`, askedBy: actorOf(p) }, p)
    if (!q) return null
    const pin: DiagramPin = { id: nid('dp'), diagramId, ...(node ? { nodeId: node.id } : { edgeId: edge!.id }), questionId: q.id, by: actorOf(p), at: nowIso() }
    set((s) => ({
      diagramPins: [...s.diagramPins, pin],
      questions: s.questions.map((x) => (x.id === q.id ? { ...x, links: { ...x.links, from: [...x.links.from, diagramId] } } : x)),
    }))
    ok(p, 'createDiagramPin', 'diagram', diagramId, `${q.key} iğnelendi: ${where}`, null, q.id)
    return get().questions.find((x) => x.id === q.id) ?? q
  },

  createDiagramRequest: (diagramId, nodeId, text, as) => {
    const p = guard(as, 'createDiagramRequest', 'diagram', diagramId)
    if (!p) return null
    const d = get().diagrams.find((x) => x.id === diagramId)
    const clean = text.trim()
    if (!d || !d.nodes.some((n) => n.id === nodeId) || !clean) return null
    const r: DiagramChangeRequest = { id: nid('dr'), diagramId, nodeId, text: clean, status: 'open', by: 'ceo', at: nowIso(), handledBy: null, handledAt: null }
    set((s) => ({ diagramRequests: [...s.diagramRequests, r] }))
    ok(p, 'createDiagramRequest', 'diagram', diagramId, `${d.nodes.find((n) => n.id === nodeId)?.label}: ${clean.slice(0, 80)}`, null, 'open')
    return r
  },

  handleDiagramRequest: (requestId, as) => {
    const p = guard(as, 'handleDiagramRequest', 'diagramRequest', requestId)
    if (!p) return false
    const r = get().diagramRequests.find((x) => x.id === requestId)
    if (!r || r.status !== 'open') return false
    set((s) => ({ diagramRequests: s.diagramRequests.map((x) => (x.id === requestId ? { ...x, status: 'handled', handledBy: actorOf(p), handledAt: nowIso() } : x)) }))
    ok(p, 'handleDiagramRequest', 'diagramRequest', requestId, 'Değişiklik isteği işlendi', 'open', 'handled')
    return true
  },

  proposeDiagramChange: (diagramId, input, as) => {
    const p = guard(as, 'proposeDiagramChange', 'diagram', diagramId)
    if (!p) return null
    const d = get().diagrams.find((x) => x.id === diagramId)
    if (!d) return null
    const addNodes = input.addNodes ?? []
    const addEdges = input.addEdges ?? []
    const removeNodes = input.removeNodes ?? []
    const removeEdges = input.removeEdges ?? []
    const nodeIds = new Set([...d.nodes.map((n) => n.id), ...addNodes.map((n) => n.id)])
    const reason = !input.summary.trim()
      ? 'Önerinin özeti boş olamaz.'
      : addNodes.length + addEdges.length + removeNodes.length + removeEdges.length === 0
        ? 'Öneride hiç değişiklik yok.'
        : addNodes.some((n) => d.nodes.some((x) => x.id === n.id))
          ? 'Eklenmek istenen düğüm zaten var.'
          : removeNodes.some((id) => !d.nodes.some((n) => n.id === id)) || removeEdges.some((id) => !d.edges.some((e) => e.id === id))
            ? 'Silinmek istenen düğüm ya da kenar diyagramda yok.'
            : addEdges.some((e) => !nodeIds.has(e.source) || !nodeIds.has(e.target) || removeNodes.includes(e.source) || removeNodes.includes(e.target))
              ? 'Eklenen kenarın uçları diyagramda yok.'
              : null
    if (reason) {
      deny(p, 'proposeDiagramChange', 'diagram', diagramId, reason)
      return null
    }
    const prop: DiagramProposal = { id: nid('dg'), diagramId, summary: input.summary.trim(), addNodes, addEdges, removeNodes, removeEdges, status: 'pending', by: actorOf(p), at: nowIso(), decidedAt: null }
    set((s) => ({
      diagramProposals: [...s.diagramProposals, prop],
      notifications: p.kind === 'agent' ? [mk({ kind: 'bildirim', title: `Diyagram önerisi · ${d.title}`, meta: `${actorOf(p)} · ${projectName(s, d.projectId)}`, projectId: d.projectId, to: `/mimari?d=${d.id}&p=${d.projectId}`, recordId: prop.id, tone: 'info' }), ...s.notifications] : s.notifications,
    }))
    ok(p, 'proposeDiagramChange', 'diagram', diagramId, prop.summary.slice(0, 80), null, 'pending')
    return prop
  },

  acceptProposal: (proposalId, as) => {
    const p = guard(as, 'acceptProposal', 'diagramProposal', proposalId)
    if (!p) return false
    const prop = get().diagramProposals.find((x) => x.id === proposalId)
    const d = prop && get().diagrams.find((x) => x.id === prop.diagramId)
    if (!prop || !d) return false
    if (prop.status !== 'pending') return deny(p, 'acceptProposal', 'diagramProposal', proposalId, 'Öneri zaten karara bağlanmış.')
    const gone = new Set(prop.removeNodes)
    const goneEdges = new Set(prop.removeEdges)
    const nodes = [...d.nodes.filter((n) => !gone.has(n.id)), ...prop.addNodes.filter((n) => !d.nodes.some((x) => x.id === n.id))]
    const kept = d.edges.filter((e) => !gone.has(e.source) && !gone.has(e.target) && !goneEdges.has(e.id))
    const edges = [...kept, ...prop.addEdges.filter((e) => !kept.some((x) => x.id === e.id) && nodes.some((n) => n.id === e.source) && nodes.some((n) => n.id === e.target))]
    const at = nowIso()
    set((s) => ({
      diagrams: s.diagrams.map((x) => (x.id === d.id ? { ...x, nodes, edges, mermaid: toMermaid(nodes, edges, directionOf(x.mermaid)), version: x.version + 1, updatedAt: at } : x)),
      diagramProposals: s.diagramProposals.map((x) => (x.id === proposalId ? { ...x, status: 'accepted', decidedAt: at } : x)),
    }))
    ok(p, 'acceptProposal', 'diagramProposal', proposalId, `Öneri kabul edildi: ${prop.summary.slice(0, 60)}`, 'pending', 'accepted')
    return true
  },

  rejectProposal: (proposalId, as) => {
    const p = guard(as, 'rejectProposal', 'diagramProposal', proposalId)
    if (!p) return false
    const prop = get().diagramProposals.find((x) => x.id === proposalId)
    if (!prop) return false
    if (prop.status !== 'pending') return deny(p, 'rejectProposal', 'diagramProposal', proposalId, 'Öneri zaten karara bağlanmış.')
    set((s) => ({ diagramProposals: s.diagramProposals.map((x) => (x.id === proposalId ? { ...x, status: 'rejected', decidedAt: nowIso() } : x)) }))
    ok(p, 'rejectProposal', 'diagramProposal', proposalId, `Öneri reddedildi: ${prop.summary.slice(0, 60)}`, 'pending', 'rejected')
    return true
  },

  resetMock: () => {
    clearSavedProjects()
    cancelAgentReplies()
    set({ ...seed(), scope: [], activeProjectId: 'sr', customerView: false, typing: null })
  },
}))

// spec-0043: hangi yoldan değişirse değişsin `openDependencies` güncel kalır (aynı dizi dönünce durur).
useStore.subscribe((s, prev) => {
  if (s.issues === prev.issues) return
  const next = withOpenDependencies(s.issues)
  if (next !== s.issues) useStore.setState({ issues: next })
})

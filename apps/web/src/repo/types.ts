import type {
  AppNotification,
  Approval,
  AuditEvent,
  Counts,
  Cycle,
  Decision,
  Delivery,
  DiagramEdge,
  DiagramNode,
  Expectation,
  Goal,
  Issue,
  IssueState,
  IssueStatus,
  Label,
  Module,
  NotifyPrefsValue,
  Phase,
  Project as DomainProject,
  Question,
  RelationType,
  Report,
  Requirement,
  Risk,
  Scope,
  Spec,
  WorkPackage,
  DraftValue,
  TypedValue,
} from '@tabtab/domain'
import type { AnswerInput, CreateIssueInput, IssuePatch, ProjectInput } from '../mocks/store'

export type { AnswerInput, CreateIssueInput, IssuePatch }

/** Her Repo yöntemi bu zarfı döner (spec-0001 §12.1). Mock'taki `false/null` dönüşleri `ok:false`'a eşlenir. */
export type Result<T> = { ok: true; data: T } | { ok: false; code: string; reason: string; status: number; /** 422: sunucunun işaretlediği alan yolları (`errors[].path`). */ fields?: string[] }

export const fail = (code: string, reason: string, status = 0, fields?: string[]): Result<never> => ({ ok: false, code, reason, status, ...(fields && fields.length > 0 ? { fields } : {}) })
export const succeed = <T,>(data: T): Result<T> => ({ ok: true, data })

export type Session = { kind: 'ceo'; customerView: boolean; username?: string } | { kind: 'agent'; agentId: string }

/** Kimliksiz giriş durumu: admin var mı, kurulum kodu gerekir mi (LAN'dan ilk kurulum), passkey ile giriş açık mı. */
export interface AuthStatus {
  adminExists: boolean
  setupCodeRequired: boolean
  passkeyLogin: boolean
  /** Yalnız yerel kipte: sunucunun kanonik adresi (spec-0009 §6). Ağ kipinde alan yoktur. */
  canonicalOrigin?: string
}

export interface AuthRepo {
  /** Oturum var mı (HttpRepo: GET /me; 401 -> `unauthenticated`). */
  me(): Promise<Result<Session>>
  /** Giriş ekranı için: admin var mı (yoksa kurulum sihirbazına), kurulum kodu gerekir mi. */
  status(): Promise<Result<AuthStatus>>
  /** Kullanıcı adı + parola ile giriş (ADR-0008). */
  login(username: string, password: string): Promise<Result<void>>
  /** İsteğe bağlı: passkey ile giriş (options -> WebAuthn -> verify). */
  loginWithPasskey(): Promise<Result<void>>
  /** İlk süper admin (kurulum sihirbazı adım 1); oturum açar. `setupCode`: loopback dışından gelirken sunucu günlüğündeki kod. */
  setupAdmin(input: { username: string; password: string; setupCode?: string }): Promise<Result<{ recoveryKey: string }>>
  /** Ayarlar > Güvenlik: mevcut parola şart. */
  changePassword(currentPassword: string, newPassword: string): Promise<Result<void>>
  /** Kurtarma anahtarı ya da host CLI `reset-password` kodu ile yeni parola; oturum açmaz, yeni anahtarı döner. */
  resetPassword(code: string, newPassword: string): Promise<Result<{ recoveryKey: string }>>
  /** Eski yol (host CLI kayıt kodu): ilk passkey. Arayüz kullanmaz; ADR-0008 sonrası isteğe bağlı. */
  enroll(enrollCode: string): Promise<Result<void>>
  /** Kurtarma: kurtarma kodu + yeni passkey; oturum açmaz (§20.4). */
  recover(recoveryCode: string): Promise<Result<void>>
  logout(): Promise<Result<void>>
  /** Müşteri görünümü anahtarı (`PUT /me/customer-view`). Sonrasında tüm sorgular geçersiz kılınmalı. */
  setCustomerView(on: boolean): Promise<Result<boolean>>
}

/**
 * Proje + arşiv zamanı (spec 0018 §7). `packages/domain` bu alanı henüz taşımaz (başka paket, başka mühendis); burada yerel olarak
 * eklenir. Arşivli değilse `null`/yok.
 */
export type Project = DomainProject & { archivedAt?: string | null }

/** `GET /projects/{id}/archive-preview` yanıtı (spec 0018 §7): arşivlemeden önce CEO'ya gösterilen sayılar. */
export interface ArchivePreview {
  openQuestions: number
  pendingApprovals: number
  pendingSignatures: number
  activeClaims: number
}

/** Arşivleme yanıtı: güncel proje + sunucunun `archiveCounts` sayıları (aynı sayılar `archive-preview` ile). */
export interface ArchiveResult {
  project: Project
  archiveCounts: ArchivePreview
}

export interface ProjectsRepo {
  /** Varsayılan: arşivliler yok. `includeArchived`: `?includeArchived=true` (yalnız CEO). */
  list(opts?: { includeArchived?: boolean }): Promise<Result<Project[]>>
  get(id: string): Promise<Result<Project>>
  create(input: ProjectInput): Promise<Result<Project>>
  update(id: string, patch: Partial<ProjectInput>): Promise<Result<Project>>
  /** `PATCH /projects/{id} {status:'archived'}` (If-Match). */
  archive(id: string): Promise<Result<ArchiveResult>>
  /** `PATCH /projects/{id} {status:'active'}` (If-Match). */
  unarchive(id: string): Promise<Result<Project>>
  archivePreview(id: string): Promise<Result<ArchivePreview>>
}

/** Durumlar, etiketler, cycle ve modüller (tüm projeler). */
export interface IssueMeta {
  states: IssueState[]
  labels: Label[]
  cycles: Cycle[]
  modules: Module[]
}

/** WP-18: sunucu sayfası; `total` sunucunun süzgeçli sayısıdır. */
export interface ListPage<T> {
  items: T[]
  nextCursor: string | null
  total: number
}
/** Sunucu sorgu parametreleri (`project`, `f.*`, `sort`, `from`, `to`); değeri olmayan anahtar gönderilmez. */
export type ListParams = Readonly<Record<string, string>>
export type PageFn<T> = (params: ListParams, cursor?: string, limit?: number) => Promise<Result<ListPage<T>>>

/** `GET /issues/{id}/activity`: denetim günlüğü + yorumlar birleşik akışı (yalnız http). */
export interface ActivityInfo {
  id: string
  at: string
  kind: 'created' | 'changed' | 'comment' | 'relation' | 'archived'
  actor: { kind: 'ceo' | 'agent' | 'system'; id: string; name: string }
  /** Hangi kanaldan: REST (arayüz), MCP (ajan), zamanlı iş, CLI. */
  via: 'rest' | 'mcp' | 'job' | 'cli'
  summary: string
  changes: Array<{ field: string; from: string | null; to: string | null }>
  text?: string
}

export interface IssuesRepo {
  /** Birleşik etkinlik akışı (yeniden eskiye, imleç sayfalama; yalnız http). */
  activity(id: string, cursor?: string, limit?: number): Promise<Result<ListPage<ActivityInfo>>>
  /** Kanban sütunu (proje durumu) WIP sınırı; `null` kaldırır. Yalnız CEO. */
  setWipLimit(projectId: string, stateId: string, limit: number | null): Promise<Result<IssueState>>
  /** WP-18: süzgeçli/sıralı sayfa (yalnız http). */
  page: PageFn<Issue>
  /** Liste satırları (http: `IssueSummary`; açıklama, yorum, etkinlik, ilişki boştur). Detay için `get`. */
  list(): Promise<Result<Issue[]>>
  get(id: string): Promise<Result<Issue>>
  /** `projectIds` verilirse proje listesi yeniden çekilmez (veri katmanı mevcut `projects` sorgusunu paylaşır). */
  meta(projectIds?: string[]): Promise<Result<IssueMeta>>
  create(input: CreateIssueInput): Promise<Result<Issue>>
  update(id: string, patch: IssuePatch): Promise<Result<Issue>>
  bulk(ids: string[], patch: IssuePatch): Promise<Result<number>>
  archive(id: string): Promise<Result<Issue>>
  setParent(id: string, parentId: string | null): Promise<Result<Issue>>
  addRelation(id: string, type: RelationType, targetId: string): Promise<Result<null>>
  removeRelation(id: string, targetId: string): Promise<Result<null>>
  addComment(id: string, text: string): Promise<Result<null>>
}

export interface QuestionsRepo {
  page: PageFn<Question>
  list(): Promise<Result<Question[]>>
  get(id: string): Promise<Result<Question>>
  answer(id: string, input: AnswerInput): Promise<Result<Question>>
  /** spec-0005: cevap yerine netleştirme iste (soru açık kalır). */
  clarify(id: string, text: string): Promise<Result<Question>>
  /** WP-12: tipli cevap (çoklu seçim, evet/hayır, sıralama, sayı, tarih, metin). */
  answerTyped(id: string, input: { value: TypedValue; comment?: string }): Promise<Result<Question>>
  /** WP-12: yarım tur taslağı (CEO). Soruyu değiştirmez. */
  saveDraft(id: string, input: { value: DraftValue | null; comment?: string }): Promise<Result<Question>>
  comment(id: string, text: string): Promise<Result<null>>
  /** Cevaplanan soru -> 'önerildi' karar. */
  toDecision(id: string): Promise<Result<Decision>>
}

export interface DecisionsRepo {
  page: PageFn<Decision>
  list(): Promise<Result<Decision[]>>
  get(id: string): Promise<Result<Decision>>
  /** Oturum yeter (ADR-0008); politika isterse WebAuthn (http: `/sign/options` bind accept -> assertion). */
  accept(id: string, optionId: string): Promise<Result<Decision>>
  supersede(id: string, input: { title: string; reason: string }): Promise<Result<Decision>>
  createSpec(id: string, input?: { title?: string; body?: string }): Promise<Result<Spec>>
  comment(id: string, text: string): Promise<Result<null>>
}

/** Spec + sürüm ve imza ayrıntıları (domain `Spec` + sunucu alanları). */
export interface SpecView extends Spec {
  /** İçerik sürüm numarası (versionN); mock'ta `versions` dizisinden türetilir. */
  versionN: number
  bodyHash: string | null
  /** Sunucunun imza doğrulaması (`signatureValid`); mock'ta null. */
  signatureValid: boolean | null
  versions: Array<{ version: string; at: string; summary: string; n: number }>
}

/** İmza ekranında gösterilen ve imzalanan baytlar: sunucu `versionN` + `bodyHash` bağlar. */
export interface SignShown {
  versionN: number
  body: string
}

export interface SignOutcome {
  unblocked: string[]
}

export interface SpecsRepo {
  page: PageFn<SpecView>
  list(): Promise<Result<SpecView[]>>
  get(id: string): Promise<Result<SpecView>>
  /** Sürümün gövdesi (fark sekmesi); `n` = versionN. */
  versionBody(id: string, n: number): Promise<Result<string>>
  /** Oturumla imza (politika `webauthn` ise passkey). `shown` imza ekranında gösterilen metin: güncel metinle uyuşmazsa `stale_spec`. */
  sign(id: string, shown: SignShown): Promise<Result<SignOutcome>>
  requestChange(id: string, reason: string): Promise<Result<SpecView>>
  reject(id: string, reason: string): Promise<Result<SpecView>>
  comment(id: string, text: string): Promise<Result<null>>
}

export interface ApprovalsRepo {
  page: PageFn<Approval>
  list(): Promise<Result<Approval[]>>
  /** İmza türü onay = spec imzası (assertion); zarf onayı ve reddi assertion ister; imza reddi yalnız not. */
  decide(id: string, decision: 'approved' | 'rejected', note?: string, shown?: SignShown): Promise<Result<Approval>>
}

export interface ExpectationsRepo {
  page: PageFn<Expectation>
  list(): Promise<Result<Expectation[]>>
  complete(id: string, note: string): Promise<Result<Expectation>>
}

export interface NotificationsRepo {
  list(): Promise<Result<AppNotification[]>>
  /** Tek sayfa (`GET /notifications?limit&cursor`; yeniden eskiye). Mock modunda yok. */
  page: PageFn<AppNotification>
  markRead(id: string): Promise<Result<null>>
  markAllRead(): Promise<Result<null>>
  /** WP-13: sunucu tarafı tercihler (kanal, sessiz saat, proje susturma). */
  prefs(): Promise<Result<NotifyPrefsValue>>
  savePrefs(prefs: NotifyPrefsValue): Promise<Result<NotifyPrefsValue>>
  /** WP-13 ek: dış bildirim (e-posta/ntfy) durumu; yapılandırılmamışsa her ikisi `configured=false`. */
  externalStatus(): Promise<Result<ExternalNotifyStatusView>>
  /** "Test gönder" (CEO; dakikada bir). */
  externalTest(): Promise<Result<{ results: Array<{ target: 'email' | 'ntfy'; ok: boolean; error: string | null }> }>>
}

export interface ExternalDeliveryView {
  id: string
  target: 'email' | 'ntfy'
  kind: 'notification' | 'test'
  title: string
  state: 'pending' | 'sent' | 'failed'
  attempts: number
  lastError: string | null
  createdAt: string
  sentAt: string | null
}

export interface ExternalNotifyStatusView {
  email: { configured: boolean; to: string[] }
  ntfy: { configured: boolean }
  deliveries: ExternalDeliveryView[]
}

/** WP-15: sunucuda kayıtlı görünüm (yalnız CEO). `query`: liste sayfasının query string'i. */
export type SavedViewListKey = 'isler' | 'sorular' | 'kararlar' | 'isterler' | 'teslimler' | 'riskler'
export interface SavedViewInfo {
  id: string
  list: SavedViewListKey
  label: string
  query: string
  createdAt: string
}
export interface SavedViewDraft {
  list: SavedViewListKey
  label: string
  query: string
}
/** CEO'nun arayüz tercihleri (sunucuda). */
export interface UiPrefsInfo {
  issues_view: string | null
}
export interface ViewsRepo {
  /** Sunucudaki arayüz tercihleri (yalnız http). */
  uiPrefs(): Promise<Result<UiPrefsInfo>>
  setUiPref(key: 'issues_view', value: string): Promise<Result<UiPrefsInfo>>
  list(list?: SavedViewListKey): Promise<Result<SavedViewInfo[]>>
  create(draft: SavedViewDraft): Promise<Result<SavedViewInfo>>
  remove(id: string): Promise<Result<null>>
}

export interface AuditFacetOptions {
  actors: string[]
  actions: string[]
}
/** Günlükteki kabul edilmiş kayıp işareti (`GET /audit/verify`). */
export interface AcceptedLoss { at: string; fromSeq: number; toSeq: number; state: 'accepted' | 'inactive'; unproven: boolean }

export interface AuditRepo {
  /** Sunucu sayfası (süzgeç + sıra + imleç); `total` süzgeçli sayıdır. */
  page: PageFn<AuditEvent>
  /** Aktör ve eylem seçenekleri (`GET /audit/facets`). */
  facets(): Promise<Result<AuditFacetOptions>>
  verify(): Promise<Result<{ ok: boolean; checked: number; brokenAtSeq?: number; acceptedLosses: AcceptedLoss[] }>>
}

export interface CountersRepo {
  /** `scope`: proje id'leri (boş/yok = tümü); http'de `GET /counters?project=` olarak gider. */
  get(scope?: readonly string[]): Promise<Result<Counts>>
}

export interface AgentToken {
  id: string
  prefix: string
  scopes: Scope[]
  projects: string[] | '*'
  expiresAt: string
  lastUsedAt: string | null
  revokedAt: string | null
  pausedAt: string | null
}

export interface AgentAccount {
  id: string
  displayName: string
  pausedAt: string | null
  tokens: AgentToken[]
}

export interface TokenRequest {
  scopes: Scope[]
  projects: string[] | '*'
  ttlDays: number
}

export interface AgentsRepo {
  list(): Promise<Result<AgentAccount[]>>
  create(id: string, displayName: string): Promise<Result<AgentAccount>>
  /** WebAuthn onaylı; düz token yalnız bu dönüşte bulunur. */
  createToken(agentId: string, req: TokenRequest): Promise<Result<{ tokenId: string; token: string }>>
  revokeToken(agentId: string, tokenId: string, reason: string): Promise<Result<null>>
  /** CEO duraklatır; gerekçe denetime düşer. */
  pauseToken(agentId: string, tokenId: string, reason: string): Promise<Result<null>>
  resumeToken(agentId: string, tokenId: string): Promise<Result<null>>
}

/** Sohbet (spec-0002): kanal ve mesaj. Mock modunda sohbet store'dadır; bu arayüz yalnız http modunda kullanılır. */
export type ChatRecordKind = 'issue' | 'question' | 'spec' | 'diagram' | 'approval' | 'document' | 'requirement'

export interface ChatChannelInfo {
  id: string
  kind: 'project' | 'dm' | 'general' | 'record'
  projectId: string | null
  agentId: string | null
  name: string
  /** Yalnız kayıt kanalında (kind = 'record'): bağlı kayıt. */
  record?: { type: ChatRecordKind; id: string; key: string; title: string; status: string } | null
  unread: number
  lastMessageAt: string | null
  lastSeq: number
}

export interface ChatMessageInfo {
  id: string
  seq: number
  channelId: string
  author: string
  /** Sunucu arındırılmış markdown; ham HTML başlangıçları `&lt;` olarak gelir. */
  text: string
  mentions: string[]
  links: Array<{ type: string; id: string; key: string }>
  createdAt: string
  /** WP-7: yüklenmiş ekler (içerik adresli URL). */
  attachments: ChatAttachmentInfo[]
  /** Metindeki iç anahtarların (#KEY, spec, belge) önizlemesi; sunucu kayıtlarından, dış adres çekilmez. */
  previews: ChatRefInfo[]
  /** Bu mesajdan üretilmiş kayıtlar; soru/onay kartı olarak gösterilir. */
  derived: ChatRefInfo[]
}

export interface ChatAttachmentInfo {
  id: string
  name: string
  mime: string
  size: number
  sha256: string
  url: string
}

export interface ChatRefInfo {
  type: 'issue' | 'question' | 'decision' | 'expectation' | 'approval' | 'spec' | 'document'
  id: string
  key: string
  title: string
  status: string
  projectId: string
  /** Kayıt arşivli bir projede (sunucu yalnız CEO'ya döner): düz metin + `archive.link.label`, bağlantı yok. */
  archived?: true
}

export type ChatConvertInput =
  | { to: 'question'; projectId?: string; title?: string; options?: Array<{ label: string }> }
  | { to: 'expectation'; projectId?: string; title?: string }
  | { to: 'approval'; projectId?: string; type: 'push' | 'deploy' | 'silme'; action?: string; impact: string; reversible: boolean }
  | { to: 'issue'; projectId?: string; title?: string }
  | { to: 'document'; projectId?: string; title?: string }

export interface ChatRepo {
  channels(): Promise<Result<{ items: ChatChannelInfo[]; totalUnread: number }>>
  /** En yeni `limit` mesaj (eskiden yeniye); `before` ile eskiye sayfalama. */
  messages(channelId: string, o?: { before?: number; limit?: number }): Promise<Result<{ items: ChatMessageInfo[]; nextBefore: number | null; lastSeq: number }>>
  send(channelId: string, text: string, attachmentIds?: string[]): Promise<Result<ChatMessageInfo>>
  /** Mesajdan soru / beklenen / onay isteği / iş / belge (sunucu tarafında, denetimli). */
  convert(messageId: string, input: ChatConvertInput): Promise<Result<{ message: ChatMessageInfo; record: ChatRefInfo }>>
  /** Sohbet eki: B3 dosya deposuna yükler (tür ve boyut sunucuda denetlenir); dönen kimlik `send`'e verilir. */
  upload(file: File, projectId?: string): Promise<Result<ChatAttachmentInfo>>
  markRead(channelId: string, upTo?: number): Promise<Result<{ cursor: number; unread: number }>>
  /** Kayıt sohbeti: kayıt başına tek kanal, yoksa oluşturulur (idempotent). */
  recordChannel(recordType: ChatRecordKind, recordId: string): Promise<Result<ChatChannelInfo>>
}

/* ---------- WP-3: planlama kayıtları (faz, iş paketi, amaç, ister, risk, teslim, rapor) ---------- */

export interface PlanRecords {
  phases: Phase
  workPackages: WorkPackage
  goals: Goal
  requirements: Requirement
  risks: Risk
  deliveries: Delivery
  reports: Report
}
export type PlanRecordKey = keyof PlanRecords

export interface PlanningRepo {
  /** WP-18: süzgeçli/sıralı sayfa (yalnız http). */
  page<K extends PlanRecordKey>(key: K, params: ListParams, cursor?: string, limit?: number): Promise<Result<ListPage<PlanRecords[K]>>>
  /** Tüm sayfalar toplanır; sunucu görünürlük ve kapsamla süzer. */
  list<K extends PlanRecordKey>(key: K): Promise<Result<Array<PlanRecords[K]>>>
  markReportRead(id: string): Promise<Result<Report>>
  /** Teslime bağlı işleri DEĞİŞTİRİR (aynı proje). */
  linkDelivery(id: string, issueIds: string[]): Promise<Result<Delivery>>
  setWorkPackagePaused(id: string, paused: boolean): Promise<Result<WorkPackage>>
}

/* ---------- B3: belge, diyagram, arama (spec-0003) ---------- */

export interface DocSummary {
  id: string
  key: string
  title: string
  projectId: string
  visibility: 'customer' | 'internal'
  status: 'draft' | 'published'
  kind: 'belge' | 'mimari' | 'adr' | 'plan' | 'rapor' | 'diger' | 'musteri_plani' | 'teknik_plan'
  book: string
  format: 'markdown' | 'tiptap'
  versionN: number
  rowVersion: number
  sourcePath: string | null
  syncState: 'none' | 'clean' | 'conflict'
  pendingProposals: number
  createdAt: string
  updatedAt: string
}
export interface DocFull extends DocSummary {
  body: string
  bodyHash: string
}
export interface VersionInfo {
  n: number
  summary: string
  author: string
  source: string
  createdAt: string
  bodyHash: string
}
export interface DiffLine {
  op: 'eq' | 'add' | 'del'
  text: string
}
export interface DocDiff {
  from: number | null
  to: number
  lines: DiffLine[]
  added: number
  removed: number
}
export interface ProposalInfo {
  id: string
  baseVersion: number
  summary: string
  status: 'pending' | 'accepted' | 'rejected'
  source: 'agent' | 'repo'
  by: string
  at: string
  stale: boolean
  /** Ajanın yazdığı metin: ekranda yalnız düz metin olarak gösterilir. */
  body: string
}

/** `GET /documents/:id/links`: sunucunun çözdüğü `[[bağ]]` hedefi (`target` = normLink(ham metin)). */
export interface DocLinkInfo {
  target: string
  kind: 'doc' | 'issue' | 'spec'
  id: string
  key: string
  title: string
}
export interface DocsRepo {
  list(): Promise<Result<DocSummary[]>>
  /** Sunucu sayfası (`project` CSV süzgeci, `limit`, `cursor`, `total`). */
  page: PageFn<DocSummary>
  /** Belgenin çözülmüş `[[bağ]]` hedefleri (çözüm yalnız sunucuda). */
  links(id: string): Promise<Result<DocLinkInfo[]>>
  get(id: string): Promise<Result<DocFull>>
  versions(id: string): Promise<Result<VersionInfo[]>>
  diff(id: string, from?: number, to?: number): Promise<Result<DocDiff>>
  create(input: { projectId: string; title: string; body: string; kind?: DocSummary['kind'] }): Promise<Result<DocFull>>
  /** Yeni gövde yeni sürüm üretir (CEO). */
  update(id: string, patch: { title?: string; body?: string; summary?: string; status?: DocSummary['status'] }): Promise<Result<DocFull>>
  proposals(id: string): Promise<Result<ProposalInfo[]>>
  decide(id: string, proposalId: string, decision: 'accept' | 'reject'): Promise<Result<null>>
  /** WP-5: bu belgeye `[[bağ]]` veren belgeler. */
  backlinks(id: string): Promise<Result<DocBacklink[]>>
  /** WP-5: sunucudaki belge şablonları. */
  templates(): Promise<Result<DocTemplateInfo[]>>
  /** WP-5: dot kaynağını sunucuda SVG'ye çevirir (süzülmüş). */
  renderDot(source: string): Promise<Result<{ svg: string }>>
}

export interface DocBacklink {
  id: string
  key: string
  title: string
  kind: DocSummary['kind']
  projectId: string
  label: string
}
export interface DocTemplateInfo {
  id: string
  name: string
  kind: DocSummary['kind']
  description: string
  title: string
  body: string
}

export interface DiagramSummary {
  id: string
  key: string
  title: string
  projectId: string
  visibility: 'customer' | 'internal'
  versionN: number
  rowVersion: number
  nodeCount: number
  pendingProposals: number
  updatedAt: string
}
export interface DiagramStepInfo {
  nodes: string[]
  edges: string[]
  text: string
}
export interface DiagramFull extends DiagramSummary {
  /** `topology`: sistem topolojisi diyagramı (yoksa akış diyagramı). */
  kind?: 'topology'
  nodes: DiagramNode[]
  edges: DiagramEdge[]
  /** WP-6: anlatım adımları ve mermaid kaynağı (kaydederken korunur). */
  steps: DiagramStepInfo[]
  mermaid?: string
}
/** WP-6: iğne konuşması (CEO ve ajan mesajları); metinler ajan/CEO yazımıdır, düz metin çizilir. */
export interface PinThreadInfo {
  id: string
  nodeId: string | null
  edgeId: string | null
  by: string
  at: string
  question: { id: string; key: string; title: string; status: string }
  messages: Array<{ id: string; by: string; role: 'ceo' | 'agent'; text: string; at: string }>
}
/** WP-6: CEO'nun işareti: seçili düğümler + istek; ajan için bağlı iş açılır. */
export interface MarkInfo {
  id: string
  nodeIds: string[]
  text: string
  by: string
  at: string
  baseVersion: number
  issueKey: string
  issueStatus: string
}
export interface DiagramDiffInfo {
  from: number | null
  to: number
  nodes: { added: string[]; removed: string[]; changed: string[] }
  edges: { added: string[]; removed: string[]; changed: string[] }
}
export interface DiagramsRepo {
  list(): Promise<Result<DiagramSummary[]>>
  get(id: string): Promise<Result<DiagramFull>>
  versions(id: string): Promise<Result<VersionInfo[]>>
  diff(id: string, from?: number, to?: number): Promise<Result<DiagramDiffInfo>>
  proposals(id: string): Promise<Result<ProposalInfo[]>>
  decide(id: string, proposalId: string, decision: 'accept' | 'reject'): Promise<Result<null>>
  /** WP-6 (yalnız http): tuvali yeni sürüm olarak kaydeder (CEO, If-Match). */
  save(id: string, body: { kind?: 'topology'; nodes: DiagramNode[]; edges: DiagramEdge[]; steps: DiagramStepInfo[]; mermaid?: string }, summary?: string): Promise<Result<DiagramFull>>
  pinThreads(id: string): Promise<Result<PinThreadInfo[]>>
  /** Düğüm/kenara soru iğneler (soru açılır, iğne bağlanır). */
  pin(id: string, projectId: string, target: { nodeId?: string; edgeId?: string }, title: string): Promise<Result<null>>
  reply(id: string, pinId: string, text: string): Promise<Result<null>>
  marks(id: string): Promise<Result<MarkInfo[]>>
  mark(id: string, nodeIds: string[], text: string): Promise<Result<MarkInfo>>
  /** Topoloji (yalnız http): şablonlar, şablondan oluşturma, docker compose YAML metninden içe aktarma (CEO). */
  templates(): Promise<Result<DiagramTemplateInfo[]>>
  createFromTemplate(projectId: string, templateId: string): Promise<Result<DiagramFull>>
  importCompose(projectId: string, yaml: string, title?: string): Promise<Result<DiagramFull>>
  /** WP-19 (F-59): draw.io (.drawio) XML metninden akış diyagramı. */
  importDrawio(projectId: string, xml: string, title?: string): Promise<Result<DiagramFull>>
}
export interface DiagramTemplateInfo {
  id: string
  name: string
  description: string
  title: string
}

export type SearchHitType = 'issue' | 'question' | 'decision' | 'spec' | 'document' | 'diagram' | 'chat' | 'pin'
export interface SearchHitInfo {
  type: SearchHitType
  id: string
  key: string
  projectId: string | null
  title: string
  /** Başlık; eşleşen sözcükler `[[ ]]` ile işaretli (özgün yazım). */
  titleMarked: string
  snippet: string
  status: string | null
  date: string
  /** Sohbette kanal, iğnede diyagram kimliği. */
  parentId: string | null
}
/** Genel arama (`/ara`) sorgusu: sunucu `/search` süzgeçleri. */
export interface SearchParams {
  q: string
  type?: SearchHitType[]
  project?: string[]
  status?: string[]
  from?: string
  to?: string
  sort?: 'relevance' | 'recent'
  limit?: number
  offset?: number
}
export interface SearchPage {
  items: SearchHitInfo[]
  total: number
  /** Tür süzgeci hariç diğer süzgeçlerle her türün sayısı. */
  counts: Record<string, number>
  /** Sunucu eşleşmeyi sınırda kesti (spec-0018 K-5); `total` bu durumda alt sınırdır. Alan isteğe bağlı. */
  capped?: boolean
  /** Eşleşmesi kesilen her tür (seçili olsun olmasın); bu türlerin sayısı alt sınırdır. Alan isteğe bağlı. */
  cappedTypes?: string[]
}
export interface SearchRepo {
  /** Palet: ilk sayfa, kısa liste. */
  query(q: string): Promise<Result<SearchHitInfo[]>>
  /** Arama sayfası: süzgeç, sıralama, sayfalama. */
  run(p: SearchParams): Promise<Result<SearchPage>>
}

/** Ajan masası ve iş kilitleri (WP-4). Yalnız http modunda anlamlıdır; mock'ta boş döner. */
export type AgentWorkStatusT = 'aktif' | 'bekliyor' | 'takildi' | 'duraklatildi'
export type AgentTokenStateT = 'yok' | 'gecerli' | 'bitiyor' | 'duraklatildi' | 'iptal' | 'suresi-doldu'
export interface IssueClaimInfo {
  id: string
  issueId: string
  issueKey: string
  projectId: string
  agentId: string
  claimedAt: string
  heartbeatAt: string
  expiresAt: string
  ttlSeconds: number
  untrusted: { title: string }
}
export interface WaitingItemInfo {
  kind: 'question' | 'approval' | 'signature'
  id: string
  key: string
  projectId: string
  untrusted: { title: string }
}
export interface AgentDeskInfo {
  agentId: string
  displayName: string
  status: AgentWorkStatusT
  pausedAt: string | null
  claims: IssueClaimInfo[]
  waiting: WaitingItemInfo[]
  lastActivityAt: string | null
  token: { state: AgentTokenStateT; expiresAt: string | null; lastUsedAt: string | null }
}
export interface AgentWorkSettingsInfo {
  maxActiveClaims: number
  defaultTtlSeconds: number
}
export interface AgentWorkRepo {
  desk(): Promise<Result<AgentDeskInfo[]>>
  claims(): Promise<Result<IssueClaimInfo[]>>
  forceRelease(claimId: string, reason: string): Promise<Result<null>>
  settings(): Promise<Result<AgentWorkSettingsInfo>>
  updateSettings(patch: Partial<AgentWorkSettingsInfo>): Promise<Result<AgentWorkSettingsInfo>>
  setPaused(agentId: string, paused: boolean): Promise<Result<null>>
}

/* ---------- Pano özeti (GET /dashboard/summary) ---------- */
export interface DashProjectStat {
  projectId: string
  phaseTitle: string | null
  cycle: { name: string; done: number; total: number } | null
  questions: number
  signatures: number
  approvals: number
  overdue: number
  blocked: number
}
export interface DashSummary {
  counts: { openQuestions: number; pendingApprovals: number; openExpectations: number; unreadNotifications: number; overdue: number; blocked: number }
  /** Kuyruk her türden en eski ≤50 açık kayıt; toplamlar `counts`'ta. */
  questions: Question[]
  approvals: Approval[]
  expectations: Expectation[]
  notifications: AppNotification[]
  delivered: Delivery[]
  projects: DashProjectStat[]
}
export interface DashboardRepo {
  summary(projects?: string[]): Promise<Result<DashSummary>>
}

/* ---------- WP-18 özet uçları ---------- */
export interface ProjectStatInfo {
  projectId: string
  phase: { id: string; title: string; status: 'planned' | 'active' | 'done'; progress: number; end: string } | null
  openIssues: number
  questions: number
  signatures: number
  approvals: number
  riskCount: number
  maxRisk: number
}
export interface GroupCountsInfo {
  backlog: number
  unstarted: number
  started: number
  completed: number
  canceled: number
}
export interface ProjectOverviewInfo {
  projectId: string
  phases: Array<{ id: string; key: string; title: string; status: 'planned' | 'active' | 'done'; progress: number; customerSummary: string; workPackages: number; issueTotal: number; issueDone: number; issueOverdue: number }>
  chain: { goals: number; requirements: number; questions: number; decisions: number; specs: number; issues: number; deliveries: number }
  issues: { groups: GroupCountsInfo; mine: number; blocked: number; overdue: number }
  cycle: { id: string; name: string; end: string; done: number; total: number } | null
}
export interface WindowStatInfo {
  id: string
  total: number
  done: number
  groups: GroupCountsInfo
}
export interface PlanRowInfo {
  id: string
  kind: 'faz' | 'cycle'
  projectId: string
  name: string
  start: string
  end: string
  status: string
  total: number
  live: number
  done: number
  phaseProgress: number | null
}
export interface NeighborInfo {
  index: number
  total: number
  prev: { id: string; key: string; title: string } | null
  next: { id: string; key: string; title: string } | null
}
export interface RefInfo {
  id: string
  key: string
  title: string
  kind: 'question' | 'decision' | 'spec' | 'doc' | 'issue' | 'requirement' | 'goal' | 'delivery' | 'risk' | 'report'
  projectId: string
  visibility: 'customer' | 'internal'
  /** Kaydın projesi arşivli (yalnız CEO yanıtında; spec-0018 D-5): bağlantı değil düz metin + etiket. Alan isteğe bağlı. */
  archived?: boolean
}
export interface DeliveryContextInfo {
  issues: Array<{ id: string; key: string; title: string }>
  requirements: string[]
  evidence: string[]
}
export interface SummaryRepo {
  projects(projects?: string[]): Promise<Result<ProjectStatInfo[]>>
  overview(projectId: string): Promise<Result<ProjectOverviewInfo>>
  cycles(projects?: string[]): Promise<Result<WindowStatInfo[]>>
  modules(projects?: string[]): Promise<Result<WindowStatInfo[]>>
  plan(projects?: string[]): Promise<Result<PlanRowInfo[]>>
  /** `params`: liste ile aynı süzgeç/sıralama parametreleri (imleç ve limit hariç). */
  neighbors(type: 'questions' | 'decisions', id: string, params: ListParams): Promise<Result<NeighborInfo>>
  refs(ids: string[]): Promise<Result<RefInfo[]>>
  deliveryContext(id: string): Promise<Result<DeliveryContextInfo>>
}

/* ---------- spec-0007: TabTab Runner ---------- */
export interface RunnerSettingsInfo {
  enabled: boolean
  projects: string[]
  debounceMinutes: number
  cacheTtlMinutes: number
  resumeMaxTranscriptTokens: number
  maxConcurrent: number
  dailyTokenCap: number
  quietStart: string | null
  quietEnd: string | null
  triageEnabled: boolean
  triageModel: string
  workerModel: string
}
export interface BaselineEntryInfo {
  id: string
  day: string
  label: string
  items: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  source: 'manual' | 'import'
  createdAt: string
}
export interface BaselineInputInfo {
  day: string
  label: string
  items: number
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  usageJson?: string
}
export interface RunnerMetricsInfo {
  days: number
  totals: { runs: number; handledItems: number; tokens: number; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; tokensPerItem: number | null; cacheHitRatio: number | null }
  byMode: Array<{ mode: 'resumed' | 'fresh' | 'triage'; runs: number; tokens: number; avgTokens: number | null }>
  daily: Array<{ day: string; tokens: number; runs: number }>
  today: { tokens: number; cap: number; capReached: boolean }
  baseline: { entries: BaselineEntryInfo[]; items: number; tokens: number; tokensPerItem: number | null }
  comparison: { runnerTokensPerItem: number | null; manualTokensPerItem: number | null; savingsRatio: number | null }
}
export interface RunnerRepo {
  settings(): Promise<Result<RunnerSettingsInfo>>
  updateSettings(patch: Partial<RunnerSettingsInfo>): Promise<Result<RunnerSettingsInfo>>
  metrics(days: number): Promise<Result<RunnerMetricsInfo>>
  addBaseline(input: BaselineInputInfo): Promise<Result<BaselineEntryInfo>>
}

/** WP-8: müşteri planı / teknik plan. Şekiller api-contract `plans.ts` ile eşittir (http modülü şemayla doğrular). */
export type PlanLinkType = 'phase' | 'requirement' | 'issue' | 'document'
export interface PlanLinkInfo {
  type: PlanLinkType
  id: string
  key: string
  title: string
  customerVisible: boolean
}
export interface PlanItemInfo {
  id: string
  projectId: string
  position: number
  title: string
  detail: string
  links: PlanLinkInfo[]
  createdAt: string
  updatedAt: string
  rowVersion: number
}
export interface PlanSetInfo {
  projectId: string
  customerDocId: string | null
  technicalDocId: string | null
  customerDocKey: string | null
  technicalDocKey: string | null
  items: PlanItemInfo[]
}
export interface CustomerSummaryInfo {
  projectId: string
  projectCode: string
  projectTitle: string
  customerName: string
  generatedAt: string
  goal: { purpose: string; objectives: string[]; successCriteria: string[] } | null
  items: Array<{ id: string; title: string; detail: string; links: Array<{ type: PlanLinkType; key: string; title: string }> }>
  phases: Array<{ key: string; title: string; status: 'planned' | 'active' | 'done'; start: string; end: string; progress: number; summary: string; late: boolean }>
  requirements: Array<{ key: string; title: string; status: 'new' | 'planned' | 'in_progress' | 'delivered'; acceptance: string[] }>
  deliveries: Array<{ key: string; title: string; status: 'planned' | 'in_review' | 'delivered'; version: string; releaseNotes: string }>
  decisions: Array<{ key: string; title: string; chosen: string | null; why: string }>
  risks: Array<{ key: string; title: string; level: 'low' | 'medium' | 'high'; mitigation: string }>
  planBody: string | null
}
export interface PlanItemInput {
  title: string
  detail?: string
  links?: Array<{ type: PlanLinkType; id: string }>
}
export interface PlansRepo {
  set(projectId: string): Promise<Result<PlanSetInfo>>
  ensure(projectId: string): Promise<Result<PlanSetInfo>>
  summary(projectId: string): Promise<Result<CustomerSummaryInfo>>
  createItem(projectId: string, input: PlanItemInput): Promise<Result<PlanItemInfo>>
  patchItem(id: string, patch: Partial<PlanItemInput> & { position?: number }): Promise<Result<PlanItemInfo>>
  deleteItem(id: string): Promise<Result<null>>
  /** Müşteri planı HTML dışa aktarma adresi (GET; çerez oturumu ile açılır). Mock modunda boş. */
  exportUrl(projectId: string, download: boolean): string
}

/** Veri kaynağı arayüzü (spec-0001 §12.1). Sohbet, belge, diyagram ve git B2'de eklenir; mock'ta store'da kalır. */
export interface Repo {
  auth: AuthRepo
  projects: ProjectsRepo
  issues: IssuesRepo
  questions: QuestionsRepo
  decisions: DecisionsRepo
  specs: SpecsRepo
  approvals: ApprovalsRepo
  expectations: ExpectationsRepo
  notifications: NotificationsRepo
  audit: AuditRepo
  counters: CountersRepo
  agents: AgentsRepo
  chat: ChatRepo
  /** WP-3 */
  planning: PlanningRepo
  /** B3 */
  docs: DocsRepo
  diagrams: DiagramsRepo
  search: SearchRepo
  /** WP-4 */
  agentWork: AgentWorkRepo
  /** spec-0007 */
  runner: RunnerRepo
  /** Pano özeti: tek istek */
  dashboard: DashboardRepo
  /** WP-18: özet sayfaları, komşular, bağ çözümü */
  summary: SummaryRepo
  /** WP-8 */
  plans: PlansRepo
  /** WP-15: kayıtlı görünümler (sunucu, yalnız CEO) */
  views: ViewsRepo
}

export type { IssueStatus }

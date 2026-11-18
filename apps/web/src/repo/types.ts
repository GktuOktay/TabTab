import type {
  AppNotification,
  Approval,
  AuditEvent,
  Counts,
  Cycle,
  Decision,
  Expectation,
  Issue,
  IssueState,
  IssueStatus,
  Label,
  Module,
  Project,
  Question,
  RelationType,
  Scope,
  Spec,
} from '@tabtab/domain'
import type { AnswerInput, CreateIssueInput, IssuePatch, ProjectInput } from '../mocks/store'

export type { AnswerInput, CreateIssueInput, IssuePatch }

/** Her Repo yöntemi bu zarfı döner (spec-0001 §12.1). Mock'taki `false/null` dönüşleri `ok:false`'a eşlenir. */
export type Result<T> = { ok: true; data: T } | { ok: false; code: string; reason: string; status: number }

export const fail = (code: string, reason: string, status = 0): Result<never> => ({ ok: false, code, reason, status })
export const succeed = <T,>(data: T): Result<T> => ({ ok: true, data })

export type Session = { kind: 'ceo'; customerView: boolean } | { kind: 'agent'; agentId: string }

export interface AuthRepo {
  /** Oturum var mı (HttpRepo: GET /me; 401 -> `unauthenticated`). */
  me(): Promise<Result<Session>>
  /** Passkey ile giriş (options -> WebAuthn -> verify). */
  login(): Promise<Result<void>>
  /** İlk kurulum: kayıt kodu + passkey kaydı; oturum açar. */
  enroll(enrollCode: string): Promise<Result<void>>
  /** Kurtarma: kurtarma kodu + yeni passkey; oturum açmaz (§20.4). */
  recover(recoveryCode: string): Promise<Result<void>>
  logout(): Promise<Result<void>>
  /** Müşteri görünümü anahtarı (`PUT /me/customer-view`). Sonrasında tüm sorgular geçersiz kılınmalı. */
  setCustomerView(on: boolean): Promise<Result<boolean>>
}

export interface ProjectsRepo {
  list(): Promise<Result<Project[]>>
  get(id: string): Promise<Result<Project>>
  create(input: ProjectInput): Promise<Result<Project>>
  update(id: string, patch: Partial<ProjectInput>): Promise<Result<Project>>
}

/** Durumlar, etiketler, cycle ve modüller (tüm projeler). */
export interface IssueMeta {
  states: IssueState[]
  labels: Label[]
  cycles: Cycle[]
  modules: Module[]
}

export interface IssuesRepo {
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
  list(): Promise<Result<Question[]>>
  get(id: string): Promise<Result<Question>>
  answer(id: string, input: AnswerInput): Promise<Result<Question>>
  comment(id: string, text: string): Promise<Result<null>>
  /** Cevaplanan soru -> 'önerildi' karar. */
  toDecision(id: string): Promise<Result<Decision>>
}

export interface DecisionsRepo {
  list(): Promise<Result<Decision[]>>
  get(id: string): Promise<Result<Decision>>
  /** WebAuthn gerekir (http: `/sign/options` bind accept -> assertion). */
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
  list(): Promise<Result<SpecView[]>>
  get(id: string): Promise<Result<SpecView>>
  /** Sürümün gövdesi (fark sekmesi); `n` = versionN. */
  versionBody(id: string, n: number): Promise<Result<string>>
  /** Passkey ile imza. `shown` imza ekranında gösterilen metin: güncel metinle uyuşmazsa `stale_spec`. */
  sign(id: string, shown: SignShown): Promise<Result<SignOutcome>>
  requestChange(id: string, reason: string): Promise<Result<SpecView>>
  reject(id: string, reason: string): Promise<Result<SpecView>>
  comment(id: string, text: string): Promise<Result<null>>
}

export interface ApprovalsRepo {
  list(): Promise<Result<Approval[]>>
  /** İmza türü onay = spec imzası (assertion); zarf onayı ve reddi assertion ister; imza reddi yalnız not. */
  decide(id: string, decision: 'approved' | 'rejected', note?: string, shown?: SignShown): Promise<Result<Approval>>
}

export interface ExpectationsRepo {
  list(): Promise<Result<Expectation[]>>
  complete(id: string, note: string): Promise<Result<Expectation>>
}

export interface NotificationsRepo {
  list(): Promise<Result<AppNotification[]>>
  markRead(id: string): Promise<Result<null>>
  markAllRead(): Promise<Result<null>>
}

export interface AuditRepo {
  list(): Promise<Result<AuditEvent[]>>
  verify(): Promise<Result<{ ok: boolean; checked: number; brokenAtSeq?: number }>>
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
export interface ChatChannelInfo {
  id: string
  kind: 'project' | 'dm'
  projectId: string | null
  agentId: string | null
  name: string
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
}

export interface ChatRepo {
  channels(): Promise<Result<{ items: ChatChannelInfo[]; totalUnread: number }>>
  /** En yeni `limit` mesaj (eskiden yeniye); `before` ile eskiye sayfalama. */
  messages(channelId: string, o?: { before?: number; limit?: number }): Promise<Result<{ items: ChatMessageInfo[]; nextBefore: number | null; lastSeq: number }>>
  send(channelId: string, text: string): Promise<Result<ChatMessageInfo>>
  markRead(channelId: string, upTo?: number): Promise<Result<{ cursor: number; unread: number }>>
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
}

export type { IssueStatus }

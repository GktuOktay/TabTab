/**
 * Yetki matrisi (K-1, spec-0001 §7.2, §20). Tek tablo: `AGENT_ACTIONS` ondan türetilir.
 * Saf: I/O yok. Principal yalnız kimlik doğrulama katmanında üretilir; burası onu yalnız okur.
 *
 * Gösterim: C = CEO oturumu, A = ajan token'ı, W = (isteğe bağlı) passkey ile ek kanıt (C+W). ADR-0008: oturum yeter; passkey
 * yalnız politika kipi `webauthn` ise zorunludur (`ctx.requireAssertion`), hiçbir yerde varsayılan olarak zorlanmaz.
 */
import type { GateName, Principal, Scope } from './types.js'
import { deny, ok, type Result } from './result.js'
import { AGENCY_GATE_ACTIONS, AGENCY_GATE_AGENT_ID } from './token-profiles.js'

export interface ActionDef {
  /** Ajan yapabilir mi (CEO her zaman yapabilir; sistem principal'ı yalnız `system` işaretli eylemi). */
  agent: boolean
  /** Ajan için gereken token kapsamı. `'gate'`: `gate:<ctx.gate>`. */
  scope?: Scope | 'gate'
  /** C+W: yüksek etkili eylem; CEO oturumu yeter, passkey assertion isteğe bağlıdır (politika `webauthn` kipinde şart). */
  webauthn?: boolean
  /** Müşteri görünümünde (önizleme) yazma yasaktır; okuma/oturum eylemleri hariç tutulur. */
  mutating: boolean
  /** Denetime yazılır mı (oturum eylemleri K-30'da dışarıda). */
  audited: boolean
}

const C = (o: Partial<ActionDef> = {}): ActionDef => ({ agent: false, mutating: true, audited: true, ...o })
const A = (scope: Scope | 'gate', o: Partial<ActionDef> = {}): ActionDef => ({ agent: true, scope, mutating: true, audited: true, ...o })

/**
 * Eylem → kural. Mock store eylem adlarıyla ve sunucu denetim `action` değerleriyle aynıdır.
 * Not: belge ve diyagram eylemleri B3'te `write:docs` kapsamını aldı; sohbet eylemleri B2'ye dek `write:comments`.
 */
export const ACTIONS: Readonly<Record<string, ActionDef>> = {
  // sorular ve kararlar
  createQuestion: A('write:questions'),
  withdrawQuestion: A('write:questions'),
  addComment: A('write:comments'),
  addIssueComment: A('write:comments'),
  answerQuestion: C(),
  /** spec-0005: CEO netleştirme ister; ajan yalnız yorumla yanıtlar (`replyToQuestion`), cevap/kapatma CEO'dadır. */
  requestClarification: C(),
  replyToQuestion: A('write:questions'),
  /** WP-12: CEO yarım turu taslak kaydeder; ajan CEO cevabından doğan değişikliği bildirir ("cevabınla değiştirdim"). */
  saveQuestionDraft: C({ audited: false }),
  reportChangeFromAnswer: A('write:questions'),
  convertQuestionToDecision: C(),
  acceptDecision: C({ webauthn: true }),
  supersedeDecision: C({ webauthn: true }),
  // spec ve onay
  createSpecFromDecision: A('write:specs'),
  submitSpec: A('write:specs'),
  reviseSpec: A('write:specs'),
  passGate: A('gate'),
  closeFinding: A('gate'),
  signSpec: C({ webauthn: true }),
  requestSpecChange: C(),
  rejectSpec: C(),
  decideApproval: C(),
  decideEnvelopeApproval: C({ webauthn: true }),
  requestApproval: A('write:approvals'),
  /** WP-14: onay politikasını yalnız CEO değiştirir (oturum yeter, ADR-0008); ajan yalnız okur (`readRecords`). */
  setApprovalPolicy: C({ webauthn: true }),
  // spec-0046: projenin imza kaynağı; okuma ve değişiklik yalnız CEO.
  readSignatureSource: C({ mutating: false, audited: false }),
  setSignatureSource: C({ webauthn: true }),
  readGitSignature: C({ mutating: false, audited: false }),
  setLane: C(),
  addGate: A('write:specs'),
  // işler
  createIssue: A('write:issues'),
  createTask: A('write:issues'),
  updateIssue: A('write:issues'),
  moveIssue: A('write:issues'),
  bulkUpdate: A('write:issues'),
  setTaskStatus: A('write:issues'),
  setTaskPaused: A('write:issues'),
  setIssueParent: A('write:issues'),
  addRelation: A('write:issues'),
  removeRelation: A('write:issues'),
  archiveIssue: C(),
  createCycle: A('write:issues'),
  updateCycle: A('write:issues'),
  deleteCycle: C(),
  /** Kanban sütunu WIP sınırı: yalnız CEO. */
  updateState: C(),
  createModule: A('write:issues'),
  updateModule: A('write:issues'),
  deleteModule: C(),
  createLabel: A('write:issues'),
  linkPullRequest: A('write:issues'),
  setCiStatus: A('write:issues'),
  // belge, diyagram, sohbet (B2/B3)
  createDoc: A('write:docs'),
  addDoc: A('write:docs'),
  /** B3: var olan belgeyi/diyagramı yalnız CEO doğrudan yazar; ajan öneri açar (`proposeDocChange`, `proposeDiagramChange`). */
  updateDoc: C(),
  proposeDocChange: A('write:docs'),
  addDocComment: A('write:comments'),
  syncDocs: C(),
  updateDiagram: C(),
  sendMessage: A('write:comments'),
  // B2 (spec-0002): okuma imleci, olay akışı, zamanlanmış işler (CEO tanımlar; çalıştırmayı `system` yapar)
  markChannelRead: C({ mutating: false, audited: false }),
  streamEvents: C({ mutating: false, audited: false }),
  createSchedule: C(),
  updateSchedule: C(),
  deleteSchedule: C(),
  createDiagram: A('write:docs'),
  createDiagramPin: A('write:docs'),
  /** WP-6: iğne konuşması (CEO ve ajan) ve CEO'nun diyagram işareti. */
  answerDiagramPin: A('write:comments'),
  createDiagramMark: C(),
  /** Topoloji: docker compose YAML metninden diyagram (yalnız CEO). */
  importDiagramCompose: C(),
  /** WP-9: Penpot bağlantısı; ajan yalnız düzenleyebildiği (kapsamdaki) kayda ekler, kaldırmayı yalnız CEO yapar. */
  addPenpotLink: A('write:docs'),
  removePenpotLink: C(),
  /** WP-19 (F-85): proje sözlüğü; ajan terim ekler, düzenleme ve silme yalnız CEO. */
  addGlossaryTerm: A('write:docs'),
  updateGlossaryTerm: C(),
  removeGlossaryTerm: C(),
  /** WP-19 (F-59): draw.io içe aktarma (yalnız CEO). */
  importDiagramDrawio: C(),
  handleDiagramRequest: A('write:comments'),
  proposeDiagramChange: A('write:docs'),
  uploadFile: A('write:docs'),
  setProjectLogo: C(),
  applyMermaid: C(),
  createDiagramRequest: C(),
  acceptProposal: C(),
  rejectProposal: C(),
  // ajan iş alımı ve kilit (WP-4, F-103): ajan alır/uzatır/bırakır; CEO zorla bırakır ve ayarları yönetir
  claimIssue: A('write:issues'),
  renewClaim: A('write:issues'),
  releaseClaim: A('write:issues'),
  forceReleaseClaim: C(),
  setAgentWorkSettings: C(),
  readAgentDesk: C({ mutating: false, audited: false }),
  // iş özeti (spec-0029): yazmak write:issues ister; okuma read ve yalnız kendi özeti.
  saveWorkSummary: A('write:issues'),
  readWorkSummary: A('read', { mutating: false, audited: false }),
  /** WP-8: müşteri planı kalemleri ve plan belgeleri yalnız CEO yazar. */
  ensurePlans: C(),
  createPlanItem: C(),
  updatePlanItem: C(),
  deletePlanItem: C(),
  // okuma (ajan için `read` kapsamı); müşteri görünümünde de çalışır
  readRecords: A('read', { mutating: false, audited: false }),
  // yalnız CEO
  createProject: C(),
  addProjectLink: C(),
  removeProjectLink: C(),
  updateProject: C(),
  // spec-0018 REQ-2: proje arşivleme yalnız CEO'dadır; ajan 403, MCP'de araç yok. `archiveProject`/`unarchiveProject` PATCH /projects/{id} durum
  // değişiminin denetim adlarıdır; `readArchivePreview` arşiv önizlemesidir (salt okunur).
  archiveProject: C(),
  unarchiveProject: C(),
  readArchivePreview: C({ mutating: false, audited: false }),
  completeExpectation: C(),
  createExpectation: A('write:issues'),
  markNotificationsRead: C({ mutating: false, audited: false }),
  verifyAudit: C({ mutating: false, audited: false }),
  readSignatures: C({ mutating: false, audited: false }),
  readCounters: C({ mutating: false, audited: false }),
  // WP-13: bildirim tercihleri yalnız CEO
  readNotifyPrefs: C({ mutating: false, audited: false }),
  updateNotifyPrefs: C(),
  // WP-13 ek: dış bildirim (e-posta/ntfy) durumu ve test gönderimi yalnız CEO
  readExternalNotify: C({ mutating: false, audited: false }),
  testExternalNotify: C(),
  // WP-15: kayıtlı görünümler yalnız CEO (ajan görmez, yazamaz)
  readSavedViews: C({ mutating: false, audited: false }),
  createSavedView: C(),
  readUiPrefs: C({ mutating: false, audited: false }),
  setUiPref: C({ audited: false }),
  deleteSavedView: C(),
  setVisibility: C(),
  linkDelivery: C(),
  markReportRead: C(),
  // Haftalık CEO özeti: oluşturma ve okuma yalnız CEO (ajan görmez); üretimi `system` işi de yapar (denetim eylemi `generateDigest`).
  generateDigest: C(),
  readDigest: C({ mutating: false, audited: false }),
  // Taşıma paketi (spec-0008): dışa/içe aktarma yalnız CEO; ajan göremez. Yükleme/analiz denetim satırı yazmaz (uygulama `importBundle` yazar).
  exportBundle: C(),
  importBundle: C(),
  analyzeImport: C({ audited: false }),
  readTransfer: C({ mutating: false, audited: false }),
  // WP-3 (planlama kayıtları): faz, iş paketi, amaç yalnız CEO; ister, risk, teslim ajan da açar ve günceller (CEO kararı olan durumlar hariç), rapor açar.
  createPhase: C(),
  updatePhase: C(),
  createWorkPackage: C(),
  updateWorkPackage: C(),
  upsertGoal: C(),
  updateGoal: C(),
  createRequirement: A('write:questions'),
  updateRequirement: A('write:questions'), // ajan: rejected/delivered CEO'nun (servis `agentStatusGuard`)
  createRisk: A('write:issues'),
  updateRisk: A('write:issues'), // ajan: accepted CEO'nun
  createDelivery: A('write:issues'),
  updateDelivery: A('write:issues'), // ajan: delivered (nihai kabul) CEO'nun
  createReport: A('write:docs'),
  createQuickRequest: C(),
  addRepository: C(),
  setProductRepository: C(),
  toggleAgentPause: C(),
  toggleWorkPackagePause: C(),
  setAutoIntake: C(),
  setIntakeRule: C(),
  setJobEnabled: C(),
  setNotifPrefs: C(),
  createAgentToken: C({ webauthn: true }),
  revokeAgentToken: C(),
  // kimlik ve ajan yönetimi (T-9, T-10): yalnız CEO
  createAgent: C(),
  updateAgent: C(),
  deleteAgent: C(),
  pauseAgentToken: C(),
  resumeAgentToken: C(),
  addCredential: C({ webauthn: true }),
  deleteCredential: C({ webauthn: true }),
  renameCredential: C(),
  // B4 (spec-0004): git bağlantısı CEO'ya aittir; ajan yalnız eylem İSTER (onay açar), yürütemez.
  connectGit: C(),
  syncGit: C(),
  requestGitAction: A('write:approvals'),
  viewUpdates: C({ mutating: false, audited: false }),
  // WP-10 (F-109, F-31, F-29): hızlı yakalama ve proje açılışı CEO'dadır; ajan proje yalnız ISTER (onay açar).
  // spec-0011 (ADR-0010): ayrı bir ajan eylemi `agentCreateProject` (write:projects) doğrudan açar; createProject/initProject CEO-only kalır.
  createCapture: C(),
  initProject: C(),
  requestProject: A('write:approvals'),
  agentCreateProject: A('write:projects'),
  // WP-11 (F-115..F-117): CI yoklaması, GitHub deposu adı, sürüm notu taslağı CEO'dadır; CI webhook'u gövde HMAC'iyle gelir.
  pollGitCi: C(),
  setGithubRepo: C(),
  createReleaseNotes: C(),
  // İlk kurulum sihirbazı: yalnız CEO (ortam kontrolü ilk passkeyden önce kimliksiz, rota içinde ayrıca denetlenir).
  viewSetup: C({ mutating: false, audited: false }),
  completeSetupStep: C(),
  skipSetupStep: C(),
  saveSetupData: C({ audited: false }),
  testBackup: C(),
  /** `/sign/options`: imza/onay/token/passkey challenge'ı almak yazma sayılır (müşteri görünümünde yok). */
  signOptions: C({ audited: false }),
  listAgents: C({ mutating: false, audited: false }),
  listCredentials: C({ mutating: false, audited: false }),
  /** Müşteri görünümü anahtarı salt okunur modda da çalışır (önizleme anahtarı, §20.7). */
  setCustomerView: C({ mutating: false, audited: false }),
}

/** Ajanın yapabildiği eylemler: matristen türetilir (elle liste tutulmaz). */
export const AGENT_ACTIONS: ReadonlySet<string> = new Set(Object.entries(ACTIONS).filter(([, d]) => d.agent).map(([k]) => k))

export const hasScope = (p: Principal, scope: Scope): boolean => p.kind === 'agent' && p.scopes.includes(scope)

/** Ajanın proje erişimi: `'*'` ya da listede. CEO ve sistem her projeyi görür. */
export function canAccessProject(p: Principal, projectId: string | undefined): boolean {
  if (p.kind !== 'agent' || projectId === undefined) return true
  return p.projects === '*' || p.projects.includes(projectId)
}

export interface AuthzContext {
  /** Eylemin dokunduğu proje (kapsam kontrolü için). */
  projectId?: string
  /** `passGate`/`closeFinding` için kapı. */
  gate?: GateName
  /** WebAuthn assertion doğrulandı mı (sunucu doğrular; mock simüle eder). */
  assertion?: boolean
  /** Politika passkey zorunlu kılıyorsa true (ADR-0008); `C+W` eylemde assertion yoksa `webauthn_required`. */
  requireAssertion?: boolean
}

/**
 * K-1: eylem yetkisi. Sıra: bilinmeyen eylem → müşteri görünümü → principal türü → kapı ajanı listesi → kapsam → proje → WebAuthn.
 * Red kodları §20.6: `agent_not_allowed`, `scope_missing`, `not_found` (proje dışı), `webauthn_required`, `customer_view_readonly`, `forbidden`.
 */
export function authorize(p: Principal, action: string, ctx: AuthzContext = {}): Result {
  const def = ACTIONS[action]
  if (!def) return deny('forbidden', `Bilinmeyen eylem: ${action}.`)
  if (p.kind === 'ceo') {
    if (p.customerView && def.mutating) return deny('customer_view_readonly', 'Müşteri görünümü salt okunurdur.')
    if (def.webauthn && ctx.requireAssertion && !ctx.assertion) return deny('webauthn_required', `${action} için passkey doğrulaması gerekir.`)
    return ok()
  }
  if (p.kind === 'system') return deny('agent_not_allowed', `Sistem (${p.job}) ${action} eylemini yapamaz.`)
  // ajan
  if (!def.agent) return deny('agent_not_allowed', `Ajan (${p.agentId}) ${action} eylemini yapamaz.`)
  // spec-0040 REQ-4: `agent_not_allowed` denetiminden sonra; yalnız CEO eylemlerinin yanıtı değişmez.
  if (p.agentId === AGENCY_GATE_AGENT_ID && !AGENCY_GATE_ACTIONS.has(action)) return deny('scope_missing', `Ajan (${p.agentId}) ${action} eylemini yapamaz.`)
  const need: Scope | undefined = def.scope === 'gate' ? (ctx.gate ? (`gate:${ctx.gate}` as Scope) : undefined) : def.scope
  if (def.scope === 'gate' && !need) return deny('scope_missing', `${action} için kapı belirtilmedi.`)
  if (need && !hasScope(p, need)) return deny('scope_missing', `Ajan (${p.agentId}) ${action} için ${need} kapsamına sahip değil.`)
  if (!canAccessProject(p, ctx.projectId)) return deny('not_found', 'Kayıt bulunamadı.')
  return ok()
}

/** Yetki sorgusu kısayolu (arayüz kolaylığı; asıl güvence servis katmanıdır). */
export const can = (p: Principal, action: string, ctx: AuthzContext = {}): boolean => authorize(p, action, { assertion: true, ...ctx }).ok

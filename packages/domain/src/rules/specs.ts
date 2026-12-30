/**
 * Spec durum makinesi ve kuralları: K-4..K-12, K-18, K-32, SP-8, SP-9 (spec-0001 §20.1, §20.2).
 * Saf: plan döner, yazmaz. Servis/store planı aynı işlemde uygular.
 */
import { hashBody } from '../hash.js'
import type { IdGen } from '../ports.js'
import { deny, ok, violation, type Result } from '../result.js'
import type { Approval, GateIndependence, GateName, Issue, IssueStatus, Principal, Spec, SpecFinding, SpecSignature, SignatureSourced } from '../types.js'
import { blocksStart, boundSpecs, unsignedBound } from './issues.js'
import { validateSpecText } from './validation.js'

export type SpecStatus = Spec['status']
export type SpecLane = 0 | 1 | 2 | 3
export const GATE_NAMES: readonly GateName[] = ['spec-critic', 'appsec', 'architecture-board']

const actorOf = (p: Principal): string => (p.kind === 'ceo' ? 'ceo' : p.kind === 'agent' ? p.agentId : `system:${p.job}`)
const tokenOf = (p: Principal): string | null => (p.kind === 'agent' ? p.tokenId : null)

/* ---------- kapı kümesi G ---------- */

/** Zorunlu kapılar: lane belirler (V-6). Lane 0/1: yok; lane 2: spec-critic (+ appsec `touches` ise); lane 3: üçü. */
export function defaultGates(lane: SpecLane, touchesSensitive = true): Spec['gates'] {
  const need: GateName[] = lane >= 3 ? ['spec-critic', 'appsec', 'architecture-board'] : lane === 2 ? (touchesSensitive ? ['spec-critic', 'appsec'] : ['spec-critic']) : []
  return GATE_NAMES.map((name) => ({ name, status: need.includes(name) ? 'pending' : 'na' }))
}

/** Mock modelinde `na` = "bu spec için gerekmiyor" (sunucuda satır yok). */
export const requiredGates = (sp: Pick<Spec, 'gates'>): Spec['gates'] => sp.gates.filter((g) => g.status !== 'na')
export const gatesComplete = (sp: Pick<Spec, 'gates'>): boolean => requiredGates(sp).every((g) => g.status === 'passed')
export const openFindingCount = (sp: Pick<Spec, 'findings'>): number => sp.findings.filter((f) => f.open).length

/** Kapılar tamamsa `awaiting_signature`, değilse `review` (K-4(d) boş küme için doğrudur). */
export const statusAfterContent = (sp: Pick<Spec, 'gates'>): 'review' | 'awaiting_signature' => (requiredGates(sp).length === 0 ? 'awaiting_signature' : 'review')

/* ---------- K-4: canSign ---------- */

export interface SignCheck {
  /** Adım-yukarı kanıt tamam mı (K-4b): oturum yeterse servis true verir; passkey zorunluysa doğrulanmış assertion. */
  assertion: boolean
  /** İstemcinin imzaladığı sürüm ve özet (varsa güncelle karşılaştırılır; K-4f). */
  expectedVersion?: string
  expectedBodyHash?: string
}

export function canSign(sp: Spec, p: Principal, c: SignCheck): Result {
  if (p.kind !== 'ceo') return deny('agent_not_allowed', `Ajan (${actorOf(p)}) imzalayamaz.`)
  if (!c.assertion) return deny('webauthn_required', 'İmza için passkey doğrulaması gerekir (politika: passkey).')
  if ((c.expectedVersion !== undefined && c.expectedVersion !== sp.version) || (c.expectedBodyHash !== undefined && c.expectedBodyHash !== hashBody(sp.body))) {
    return deny('version_conflict', `${sp.key}: imzalanan sürüm güncel değil.`)
  }
  if (sp.status === 'signed') return violation('already_signed', `${sp.key} zaten imzalı.`)
  if (sp.status !== 'awaiting_signature') return violation('wrong_stage', `${sp.key} "İmza bekliyor" aşamasında değil.`)
  if (!gatesComplete(sp)) return violation('gates_pending', `${sp.key}: tüm kapılar geçmedi.`)
  const open = openFindingCount(sp)
  if (open > 0) return violation('open_findings', `${sp.key}: ${open} açık bulgu var.`)
  return ok()
}

export interface UnblockStep {
  id: string
  /** Yeni durum; `null` = durum değişmez (engel başka imzasız spec'e devredildi). */
  to: IssueStatus | null
  blockedBySpecId: string | null
  blockedPrevStatus: IssueStatus | null
}

export interface SignPlan {
  signature: SpecSignature
  /** K-5: bu spec yüzünden engelli işler önceki durumuna döner; başka imzasız spec kalmışsa engel ona devredilir. */
  issues: UnblockStep[]
  /** Tamamen açılan iş id'leri (ilgili Beklenenler kapanır). */
  unblocked: string[]
  /** Bekleyen imza onayları `approved` olur. */
  approveApprovalIds: string[]
}

/** K-5 + SP-9. `canSign` geçtikten sonra çağrılır. Elle `blocked` yapılmış işler (`blockedBySpecId` yok) etkilenmez. */
export function planSign(sp: Spec, w: { specs: ReadonlyArray<Spec>; issues: ReadonlyArray<Issue>; approvals: ReadonlyArray<Approval> }, at: string, method: 'session' | 'passkey' = 'passkey'): SignPlan {
  const steps: UnblockStep[] = []
  const unblocked: string[] = []
  for (const t of w.issues) {
    if (t.archived || t.status !== 'blocked' || t.blockedBySpecId !== sp.id) continue
    const remaining = unsignedBound(t, w.specs, w.issues, [sp.id])
    if (remaining.length) steps.push({ id: t.id, to: null, blockedBySpecId: remaining[0].id, blockedPrevStatus: t.blockedPrevStatus ?? null })
    else {
      steps.push({ id: t.id, to: t.blockedPrevStatus ?? 'todo', blockedBySpecId: null, blockedPrevStatus: null })
      unblocked.push(t.id)
    }
  }
  return {
    signature: { by: 'ceo', at, version: sp.version, method, bodyHash: hashBody(sp.body), body: sp.body },
    issues: steps,
    unblocked,
    approveApprovalIds: w.approvals.filter((a) => a.specId === sp.id && a.type === 'imza' && a.status === 'pending').map((a) => a.id),
  }
}

/* ---------- imza onayı (tek davranış) ---------- */

/** `awaiting_signature`'a her girişte bir `imza` onayı açılır; zaten bekleyen varsa yenisi açılmaz. */
export const needsSignApproval = (sp: Pick<Spec, 'id'>, approvals: ReadonlyArray<Approval>): boolean => !approvals.some((a) => a.specId === sp.id && a.type === 'imza' && a.status === 'pending')

/* ---------- K-6: reviseSpec ---------- */

export interface ReviseInput {
  body: string
  note: string
  /** İstemcinin gördüğü sürüm (varsa); uyuşmazsa version_conflict. */
  expectedVersion?: string
}

export interface ReviseBlock {
  id: string
  prev: IssueStatus
}

export interface RevisePlan {
  /** Depolanacak gövde (NFC + `\n`). */
  body: string
  note: string
  status: 'review' | 'awaiting_signature'
  /** Kapılar sıfırlanmış (`na` kalır). */
  gates: Spec['gates']
  signatureRevoked: boolean
  /** Düşen imza geçmişe eklenecek (reason = not). */
  revokedSignature: (SpecSignature & { revokedAt: string; reason: string }) | null
  /** Bağlı backlog|todo|doing|review işler `blocked` olur (§20.2). `done` dokunulmaz. */
  reblock: ReviseBlock[]
  doneIssuesUnaffected: string[]
  /** Bekleyen imza onayı kapanır (`superseded_by_version`). */
  closeApprovalIds: string[]
  /** G boşsa yeni sürüm hazır: hemen imza onayı açılır. */
  openApproval: boolean
  author: string
  authorTokenId: string | null
}

const REVISABLE: ReadonlySet<SpecStatus> = new Set(['draft', 'review', 'changes_requested', 'awaiting_signature', 'signed'])

export function planRevise(sp: Spec & SignatureSourced, input: ReviseInput, p: Principal, w: { specs: ReadonlyArray<Spec>; issues: ReadonlyArray<Issue>; approvals: ReadonlyArray<Approval> }, at: string): Result<RevisePlan> {
  if (p.kind === 'system') return deny('agent_not_allowed', 'Sistem spec yazamaz.')
  if (!REVISABLE.has(sp.status)) return violation('wrong_stage', `${sp.key} "${sp.status}" aşamasında; yeni sürüm açılamaz.`)
  if (!input.body.trim()) return deny('validation_failed', 'Spec metni boş olamaz.', { fields: [{ path: 'body', code: 'required' }] })
  if (!input.note.trim()) return deny('validation_failed', 'Sürüm notu zorunlu.', { fields: [{ path: 'note', code: 'required' }] })
  if (input.expectedVersion !== undefined && input.expectedVersion !== sp.version) return deny('version_conflict', `${sp.key}: sürüm güncel değil (şimdi ${sp.version}).`)
  const text = validateSpecText(input.body)
  if (!text.ok) return text
  if (text.text === sp.body) return violation('same_body', 'Metin değişmedi; yeni sürüm açılmadı.')
  const gates = sp.gates.map((g) => (g.status === 'na' ? g : { ...g, status: 'pending' as const }))
  const status = statusAfterContent({ gates })
  const bound = (t: Issue) => !t.archived && boundSpecs(t, [sp], w.issues).length > 0
  // Yeni sürüm işi ancak spec yeni hâliyle işi durduruyorsa engeller (spec-0046 REQ-8).
  const blocks = blocksStart({ status, signatureSource: sp.signatureSource })
  const reblock = w.issues.filter((t) => blocks && bound(t) && ['backlog', 'todo', 'doing', 'review'].includes(t.status)).map((t) => ({ id: t.id, prev: t.status }))
  return ok({
    body: text.text,
    note: input.note.trim(),
    status,
    gates,
    signatureRevoked: sp.signature !== null,
    revokedSignature: sp.signature ? { ...sp.signature, revokedAt: at, reason: input.note.trim() } : null,
    reblock,
    doneIssuesUnaffected: w.issues.filter((t) => bound(t) && t.status === 'done').map((t) => t.key),
    closeApprovalIds: w.approvals.filter((a) => a.specId === sp.id && a.type === 'imza' && a.status === 'pending').map((a) => a.id),
    openApproval: status === 'awaiting_signature',
    author: sp.author ?? actorOf(p),
    authorTokenId: tokenOf(p),
  })
}

/**
 * KR-1 / KA-35: kapı bağımsızlığı. `same_token`: bir kapının token'ı spec sürümünü ya da başka bir kapıyı yazanla aynı;
 * `same_os_user`: spec'i ajan yazmış ve kapıyı başka bir token yazmış (hepsi tek ajan OS kullanıcısında, B-2);
 * `independent`: spec sürümünü ajan token'ı yazmamış (CEO) ve token paylaşımı yok, ya da henüz token'lı kapı yok.
 */
export function gateIndependence(sp: Pick<Spec, 'authorTokenId' | 'gateTokens'>): { level: GateIndependence; sharedGates: GateName[] } {
  const entries = Object.entries(sp.gateTokens ?? {}) as Array<[GateName, string]>
  const shared = entries.filter(([g, t]) => sp.authorTokenId === t || entries.some(([g2, t2]) => g2 !== g && t2 === t)).map(([g]) => g)
  if (shared.length) return { level: 'same_token', sharedGates: shared }
  if (entries.length && sp.authorTokenId) return { level: 'same_os_user', sharedGates: [] }
  return { level: 'independent', sharedGates: [] }
}

/* ---------- SP-8: submit ---------- */

export interface SubmitPlan {
  status: 'review' | 'awaiting_signature'
  openApproval: boolean
}

/** `draft` → `G` boşsa `awaiting_signature`, değilse `review`. Ajan yalnız kendi yazdığı spec'i gönderir. */
export function planSubmit(sp: Spec, p: Principal): Result<SubmitPlan> {
  if (p.kind === 'system') return deny('agent_not_allowed', 'Sistem spec gönderemez.')
  if (p.kind === 'agent' && sp.author !== undefined && sp.author !== p.agentId) return deny('agent_not_allowed', `Ajan (${p.agentId}) yalnız kendi yazdığı spec'i gönderebilir.`)
  if (sp.status !== 'draft') return violation('wrong_stage', `${sp.key} taslak değil; gönderilemez.`)
  if (!sp.body.trim()) return deny('validation_failed', 'Spec metni boş olamaz.', { fields: [{ path: 'body', code: 'required' }] })
  const status = statusAfterContent(sp)
  return ok({ status, openApproval: status === 'awaiting_signature' })
}

/* ---------- K-7, K-8, K-12: passGate ---------- */

export interface GateInput {
  gate: GateName
  result: 'passed' | 'failed'
  findings?: Array<{ severity: SpecFinding['severity']; text: string }>
  expectedVersion?: string
}

export interface GatePlan {
  gates: Spec['gates']
  findings: SpecFinding[]
  status: SpecStatus
  /** Tüm kapılar geçti ve açık bulgu yok: `awaiting_signature` + imza onayı + bildirim. */
  complete: boolean
  previous: string
  gateToken: string | null
}

/**
 * K-7: spec `review` olmalı; kapı spec'te gerekli (`na` değil); `passed` bulgu taşıyamaz, `failed` en az bir bulgu ister;
 * aynı kapının eski bulguları kapanır. K-8: yazar kendi spec'ine (CEO dahil) kapı yazamaz (`self_review`);
 * güncel sürümü yazan token kapı yazamaz (`self_review_token`). K-12: kapsam `authorize(passGate,{gate})` ile; ad eşleşmesi yok.
 */
export function planGate(sp: Spec, input: GateInput, p: Principal, ids: IdGen): Result<GatePlan> {
  const who = actorOf(p)
  if (sp.author !== undefined && sp.author === who) return deny('self_review', `${who} yazdığı ${sp.key} için kapı sonucu yazamaz.`)
  if (p.kind === 'agent' && sp.authorTokenId && sp.authorTokenId === p.tokenId) return deny('self_review_token', `${sp.key} sürümünü yazan token kapı sonucu yazamaz.`)
  if (input.expectedVersion !== undefined && input.expectedVersion !== sp.version) return deny('version_conflict', `${sp.key}: sürüm güncel değil (şimdi ${sp.version}).`)
  if (sp.status !== 'review') return violation('wrong_stage', `${sp.key} "${sp.status}" aşamasında; kapı yalnız incelemede işlenir.`)
  const g = sp.gates.find((x) => x.name === input.gate)
  if (!g) return deny('validation_failed', `${sp.key}: ${input.gate} kapısı yok.`, { fields: [{ path: 'gate', code: 'unknown' }] })
  if (g.status === 'na') return deny('validation_failed', `${sp.key}: ${input.gate} bu spec için gerekmiyor.`, { fields: [{ path: 'gate', code: 'not_required' }] })
  const clean = (input.findings ?? []).filter((f) => f.text.trim())
  if (input.result === 'passed' && clean.length) return deny('validation_failed', 'Geçti sonucunda bulgu verilemez.', { fields: [{ path: 'findings', code: 'not_allowed' }] })
  if (input.result === 'failed' && !clean.length) return deny('validation_failed', 'Kalan kapı için en az bir bulgu gerekir.', { fields: [{ path: 'findings', code: 'required' }] })
  const added: SpecFinding[] = clean.map((f) => ({ id: ids.next('f'), gate: input.gate, severity: f.severity, text: f.text.trim(), open: true }))
  const gates = sp.gates.map((x) => (x.name === input.gate ? { ...x, status: input.result } : x))
  const findings = [...sp.findings.map((f) => (f.gate === input.gate ? { ...f, open: false } : f)), ...added]
  const complete = gatesComplete({ gates }) && findings.every((f) => !f.open)
  return ok({ gates, findings, status: complete ? 'awaiting_signature' : sp.status, complete, previous: g.status, gateToken: tokenOf(p) })
}

/** Bulgu kapatma (§20.1): CEO ya da bulguyu açan kapı kapsamı; yalnız güncel sürüm bulguları, spec imzalı/reddedilmiş değil. */
export function planCloseFinding(sp: Spec, findingId: string, note: string): Result<{ finding: SpecFinding }> {
  const f = sp.findings.find((x) => x.id === findingId)
  if (!f) return deny('not_found', 'Bulgu bulunamadı.')
  if (!f.open) return violation('wrong_stage', 'Bulgu zaten kapalı.')
  if (sp.status === 'signed' || sp.status === 'rejected') return violation('wrong_stage', `${sp.key} ${sp.status === 'signed' ? 'imzalı' : 'reddedilmiş'}; bulgu kapatılamaz.`)
  if (!note.trim()) return deny('validation_failed', 'Kapatma notu zorunlu.', { fields: [{ path: 'note', code: 'required' }] })
  return ok({ finding: f })
}

/* ---------- K-9, K-10: değişiklik isteği ve kalıcı ret ---------- */

const CHANGE_FROM: ReadonlySet<SpecStatus> = new Set(['review', 'awaiting_signature'])
const REJECT_FROM: ReadonlySet<SpecStatus> = new Set(['draft', 'review', 'awaiting_signature', 'changes_requested'])

export interface DecisionPlan {
  status: 'changes_requested' | 'rejected'
  note: string
  /** Bekleyen imza onayları `rejected` olur (not = gerekçe). */
  rejectApprovalIds: string[]
}

function decide(kind: 'changes_requested' | 'rejected', sp: Spec, reason: string, p: Principal, approvals: ReadonlyArray<Approval>): Result<DecisionPlan> {
  if (p.kind !== 'ceo') return deny('agent_not_allowed', `Ajan (${actorOf(p)}) bu eylemi yapamaz.`)
  const label = kind === 'rejected' ? 'Ret' : 'Değişiklik'
  if (!reason.trim()) return deny('validation_failed', `${label} gerekçesi zorunlu.`, { fields: [{ path: 'reason', code: 'required' }] })
  if (sp.status === 'signed' || sp.status === 'rejected') {
    return violation('wrong_stage', `${sp.key} ${sp.status === 'signed' ? 'imzalı' : kind === 'rejected' ? 'zaten reddedilmiş' : 'reddedilmiş'}; bu eylem uygulanamaz.`)
  }
  if (!(kind === 'rejected' ? REJECT_FROM : CHANGE_FROM).has(sp.status)) return violation('wrong_stage', `${sp.key} "${sp.status}" aşamasında; bu eylem uygulanamaz.`)
  return ok({ status: kind, note: reason.trim(), rejectApprovalIds: approvals.filter((a) => a.specId === sp.id && a.type === 'imza' && a.status === 'pending').map((a) => a.id) })
}

/** K-9: yalnız CEO; gerekçe zorunlu; signed/rejected uygulanamaz. Geri dönüşlü. */
export const planRequestChange = (sp: Spec, reason: string, p: Principal, approvals: ReadonlyArray<Approval>): Result<DecisionPlan> => decide('changes_requested', sp, reason, p, approvals)
/** K-10: kalıcı ret (son durum). */
export const planReject = (sp: Spec, reason: string, p: Principal, approvals: ReadonlyArray<Approval>): Result<DecisionPlan> => decide('rejected', sp, reason, p, approvals)

/* ---------- K-11: decideApproval ---------- */

export type ApprovalRoute =
  | { route: 'sign'; spec: Spec }
  | { route: 'request_change'; spec: Spec; reason: string }
  | { route: 'envelope'; reason: string }

/** Onay kararının hangi kurala gideceği. İmza onayı spec kurallarını atlayamaz. */
export function routeApproval(ap: Approval, spec: Spec | undefined, decision: 'approved' | 'rejected', note: string, p: Principal, assertion: boolean): Result<ApprovalRoute> {
  if (p.kind !== 'ceo') return deny('agent_not_allowed', `Ajan (${actorOf(p)}) onay kararı veremez.`)
  if (ap.status !== 'pending') return violation('approval_stale', `${ap.title} zaten karara bağlanmış.`)
  const reason = note.trim()
  if (decision === 'rejected' && !reason) return deny('validation_failed', 'Ret gerekçesi zorunlu.', { fields: [{ path: 'note', code: 'required' }] })
  if (ap.type === 'imza') {
    if (!ap.specId || !spec) return deny('not_found', 'İmza onayının spec kaydı bulunamadı.')
    if (spec.status === 'signed' || spec.status === 'rejected') return violation('approval_stale', `${spec.key} ${spec.status === 'signed' ? 'zaten imzalı' : 'reddedilmiş'}; bu onay kararlanamaz.`)
    return decision === 'approved' ? ok({ route: 'sign', spec }) : ok({ route: 'request_change', spec, reason })
  }
  if (!assertion) return deny('webauthn_required', 'Bu onay için passkey doğrulaması gerekir.')
  return ok({ route: 'envelope', reason })
}

/** K-34: ajan başına en çok 5 açık zarf onayı; imza onayı elle açılamaz. */
export const MAX_PENDING_ENVELOPE = 5
export function checkRequestApproval(approvals: ReadonlyArray<Approval>, agentId: string, type: Approval['type']): Result {
  if (type === 'imza') return deny('validation_failed', 'İmza onayı elle açılamaz.', { fields: [{ path: 'type', code: 'not_allowed' }] })
  const open = approvals.filter((a) => a.status === 'pending' && a.type !== 'imza' && a.requestedBy === agentId).length
  return open >= MAX_PENDING_ENVELOPE ? violation('too_many_pending', `Ajan başına en çok ${MAX_PENDING_ENVELOPE} açık onay olabilir.`) : ok()
}

/* ---------- K-18: karardan spec ---------- */

export interface CreateSpecInput {
  title?: string
  body?: string
  lane?: SpecLane
}

/** Spec taslağını üretir (sürüm 1, etiket 0.1, kapılar lane'den). `n` küresel sıra numarasıdır. */
export function buildSpecFromDecision(
  d: { id: string; key: string; title: string; status: string; projectId: string; phaseId: string | null; options: Array<{ id: string; label: string }>; chosenOptionId: string | null },
  input: CreateSpecInput,
  p: Principal,
  n: number,
  at: string,
): Result<{ spec: Spec }> {
  if (d.status !== 'accepted') return violation('decision_not_accepted', `${d.key} kabul edilmeden spec açılamaz.`)
  const title = input.title?.trim() || d.title
  const chosen = d.options.find((o) => o.id === d.chosenOptionId)
  const raw = input.body ?? `## Amaç\n\n${title}.\n\n## Kapsam\n\n- Karar: ${d.key}${chosen ? ` (${chosen.label})` : ''}\n\n## Kabul ölçütleri\n\n1. AS-1: ${d.key} kararı uygulanır.`
  const t = validateSpecText(title, 'title')
  if (!t.ok) return t
  const b = validateSpecText(raw)
  if (!b.ok) return b
  const key = `spec-${String(n).padStart(4, '0')}`
  const lane = input.lane ?? 2
  return ok({
    spec: {
      id: key,
      key,
      title: t.text,
      status: 'draft',
      phaseId: d.phaseId,
      projectId: d.projectId,
      visibility: 'internal',
      links: { from: [d.id], to: [] },
      createdAt: at,
      updatedAt: at,
      version: '0.1',
      lane: lane as Spec['lane'],
      gates: defaultGates(lane),
      findings: [],
      signature: null,
      signatureHistory: [],
      body: b.text,
      versions: [{ version: '0.1', at, summary: `${d.key} kararından oluşturuldu` }],
      comments: [],
      author: actorOf(p),
      authorTokenId: tokenOf(p),
      gateTokens: {},
    },
  })
}

/* ---------- lane ve kapı ekleme ---------- */

/** Lane değişikliği yalnız CEO, yalnız `draft|review` (§20.1); kapılar yeniden hesaplanır (sonuçlar korunur). */
export function planSetLane(sp: Spec, lane: SpecLane, p: Principal): Result<{ gates: Spec['gates'] }> {
  if (p.kind !== 'ceo') return deny('agent_not_allowed', 'Lane değişikliği yalnız CEO.')
  if (sp.status !== 'draft' && sp.status !== 'review') return violation('wrong_stage', `${sp.key} "${sp.status}" aşamasında; lane değişmez.`)
  const next = defaultGates(lane)
  const gates = next.map((g) => {
    const cur = sp.gates.find((x) => x.name === g.name)
    return g.status === 'na' ? (cur && cur.status !== 'na' ? cur : g) : { ...g, status: cur && cur.status !== 'na' ? cur.status : g.status }
  })
  return ok({ gates })
}

/** Lane'in istemediği kapı eklenebilir; lane'in istediği kapı kaldırılamaz (`na` yapılamaz). */
export function planAddGate(sp: Spec, gate: GateName): Result<{ gates: Spec['gates'] }> {
  if (sp.status !== 'draft' && sp.status !== 'review') return violation('wrong_stage', `${sp.key} "${sp.status}" aşamasında; kapı eklenemez.`)
  const g = sp.gates.find((x) => x.name === gate)
  if (g && g.status !== 'na') return deny('rule_violation', `${gate} kapısı zaten zorunlu.`)
  return ok({ gates: sp.gates.map((x) => (x.name === gate ? { ...x, status: 'pending' as const } : x)) })
}


import type {
  AppNotification as NotificationSchema,
  Approval as ApprovalSchema,
  AuditEntry as AuditSchema,
  Cycle as CycleSchema,
  Decision as DecisionSchema,
  Expectation as ExpectationSchema,
  Issue as IssueSchema,
  IssueState as IssueStateSchema,
  IssueSummary as IssueSummarySchema,
  Label as LabelSchema,
  Module as ModuleSchema,
  Question as QuestionSchema,
  Spec as SpecSchema,
  z,
} from '@tabtab/api-contract'
import type { AppNotification, Approval, AuditEvent, Cycle, Decision, Expectation, Issue, IssueState, Label, Module, Question } from '@tabtab/domain'
import type { SpecView } from './types'

/** Sözleşme (api-contract) -> ön yüz (domain) eşlemeleri. `rowVersion` ETag önbelleğinde tutulur; `links` sözleşmede yok (§20.9). */
const NO_LINKS = () => ({ from: [] as string[], to: [] as string[] })

type C<T extends z.ZodType> = z.infer<T>

export function toIssue(i: C<typeof IssueSchema> | C<typeof IssueSummarySchema>): Issue {
  const { rowVersion: _rv, ...rest } = i
  void _rv
  return {
    description: '',
    relations: [],
    refs: [],
    attachments: [],
    comments: [],
    activity: [],
    ...rest,
    links: NO_LINKS(),
  } as Issue
}

export const toState = (s: C<typeof IssueStateSchema>): IssueState => s as IssueState
export const toLabel = (l: C<typeof LabelSchema>): Label => l as Label
export function toCycle(c: C<typeof CycleSchema>): Cycle {
  const { rowVersion: _rv, ...rest } = c
  void _rv
  return rest as Cycle
}
export function toModule(m: C<typeof ModuleSchema>): Module {
  const { rowVersion: _rv, ...rest } = m
  void _rv
  return rest as Module
}

/**
 * Soru durumu eşlemesi (§20.9 C-20). Sözleşme (sunucu) `open|answered|withdrawn|converted`; ön yüz (domain) `open|answered|decided|withdrawn`.
 * Tek fark: `converted` (karara dönüştürüldü) ön yüzde `decided` adıyla gösterilir ("Karar").
 */
export const QUESTION_STATUS_FROM_API: Record<C<typeof QuestionSchema>['status'], Question['status']> = {
  open: 'open',
  clarification_requested: 'clarification_requested',
  answered: 'answered',
  withdrawn: 'withdrawn',
  converted: 'decided',
}

/** Geri çekilen soru da döner (`status: 'withdrawn'`); listede "Geri çekildi" süzgeciyle ayrılır. */
export function toQuestion(q: C<typeof QuestionSchema>): Question {
  const { rowVersion: _rv, status, ...rest } = q
  void _rv
  return { ...rest, status: QUESTION_STATUS_FROM_API[status], links: NO_LINKS() }
}

export function toDecision(d: C<typeof DecisionSchema>): Decision {
  const { rowVersion: _rv, ...rest } = d
  void _rv
  return { ...rest, links: NO_LINKS() }
}

export function toSpec(s: C<typeof SpecSchema>): SpecView {
  const { rowVersion: _rv, versionN, versionLabel, signature, signatureHistory, versions, ...rest } = s
  void _rv
  const label = (n: number) => versions.find((v) => v.n === n)?.label ?? String(n)
  const sorted = [...versions].sort((a, b) => b.n - a.n)
  return {
    ...rest,
    version: versionLabel,
    versionN,
    bodyHash: s.bodyHash,
    signatureValid: signature ? signature.signatureValid && !signature.credentialRevoked : null,
    signature: signature ? { by: signature.by, at: signature.at, version: label(signature.versionN), method: signature.method, bodyHash: signature.bodyHash, body: signature.body } : null,
    signatureHistory: signatureHistory.map((h) => ({ by: h.by, at: h.at, version: label(h.versionN), method: h.method, bodyHash: h.bodyHash, body: h.body, revokedAt: h.revokedAt, reason: h.reason })),
    versions: sorted.map((v) => ({ version: v.label, at: v.at, summary: v.summary, n: v.n })),
    links: NO_LINKS(),
  }
}

export function toApproval(a: C<typeof ApprovalSchema>): Approval {
  const { rowVersion: _rv, ...rest } = a
  void _rv
  return { ...rest, links: NO_LINKS() }
}

export function toExpectation(e: C<typeof ExpectationSchema>): Expectation {
  const { rowVersion: _rv, ...rest } = e
  void _rv
  return { ...rest, links: NO_LINKS() }
}

export const toNotification = (n: C<typeof NotificationSchema>): AppNotification => n

export function toAudit(a: C<typeof AuditSchema>): AuditEvent {
  return {
    id: `a-${a.seq}`,
    at: a.at,
    actor: a.actor,
    action: a.action,
    recordType: a.recordType,
    recordId: a.recordId,
    summary: a.reason ? `${a.summary} · ${a.reason}` : a.summary,
    before: null,
    after: null,
    result: a.result === 'ok' ? 'başarılı' : 'reddedildi',
    ...(a.queuedAt && { queuedAt: a.queuedAt }),
  }
}

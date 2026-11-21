import { useMemo } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { Approval, Decision, Delivery, DraftValue, Expectation, Issue, IssueState, Project, Question, RelationType, Report, Spec, TypedValue, WorkPackage } from '@tabtab/domain'
import { pushFlag } from '../ui/flags'
import type { ProjectInput } from '../mocks/store'
import { DATA_SOURCE, repo, type AgentAccount, type AnswerInput, type CreateIssueInput, type IssuePatch, type Result, type SignOutcome, type SignShown, type SpecView, type TokenRequest } from '../repo'
import { keys } from './keys'
import { useMockTick } from './records'

/** İmza penceresi ve karar ekranları bu hataları kendi içinde gösterir; ayrıca flag çıkmaz. */
const INLINE = new Set(['webauthn_cancelled', 'webauthn_failed', 'webauthn_exists', 'assertion_invalid', 'webauthn_required', 'stale_spec'])

/** Yazma eylemleri (mutasyon + ilgili sorguların geçersiz kılınması). Hepsi `Result` döner; hata flag'i http modunda burada üretilir (mock'ta store üretir). */
export interface Actions {
  createProject(input: ProjectInput): Promise<Result<Project>>
  updateProject(id: string, patch: Partial<ProjectInput>): Promise<Result<Project>>
  createIssue(input: CreateIssueInput): Promise<Result<Issue>>
  updateIssue(id: string, patch: IssuePatch): Promise<Result<Issue>>
  bulkUpdateIssues(ids: string[], patch: IssuePatch): Promise<Result<number>>
  archiveIssue(id: string): Promise<Result<Issue>>
  /** Kanban sütunu WIP sınırı (sunucuda; yalnız CEO). `null` kaldırır. */
  setWipLimit(projectId: string, stateId: string, limit: number | null): Promise<Result<IssueState>>
  setIssueParent(id: string, parentId: string | null): Promise<Result<Issue>>
  addRelation(id: string, type: RelationType, targetId: string): Promise<Result<null>>
  removeRelation(id: string, targetId: string): Promise<Result<null>>
  addIssueComment(id: string, text: string): Promise<Result<null>>
  answerQuestion(id: string, input: AnswerInput): Promise<Result<Question>>
  requestClarification(id: string, text: string): Promise<Result<Question>>
  /** WP-12: tipli cevap ve yarım tur taslağı. */
  answerTyped(id: string, input: { value: TypedValue; comment?: string }): Promise<Result<Question>>
  saveQuestionDraft(id: string, input: { value: DraftValue | null; comment?: string }): Promise<Result<Question>>
  addQuestionComment(id: string, text: string): Promise<Result<null>>
  convertQuestionToDecision(id: string): Promise<Result<Decision>>
  acceptDecision(id: string, optionId: string): Promise<Result<Decision>>
  supersedeDecision(id: string, input: { title: string; reason: string }): Promise<Result<Decision>>
  createSpecFromDecision(id: string, input?: { title?: string; body?: string }): Promise<Result<Spec>>
  addDecisionComment(id: string, text: string): Promise<Result<null>>
  signSpec(id: string, shown: SignShown): Promise<Result<SignOutcome>>
  requestSpecChange(id: string, reason: string): Promise<Result<SpecView>>
  rejectSpec(id: string, reason: string): Promise<Result<SpecView>>
  addSpecComment(id: string, text: string): Promise<Result<null>>
  decideApproval(id: string, decision: 'approved' | 'rejected', note?: string, shown?: SignShown): Promise<Result<Approval>>
  completeExpectation(id: string, note: string): Promise<Result<Expectation>>
  markNotificationRead(id: string): Promise<Result<null>>
  markAllNotificationsRead(): Promise<Result<null>>
  setCustomerView(on: boolean): Promise<Result<boolean>>
  markReportRead(id: string): Promise<Result<Report>>
  linkDelivery(id: string, issueIds: string[]): Promise<Result<Delivery>>
  setWorkPackagePaused(id: string, paused: boolean): Promise<Result<WorkPackage>>
  createAgent(id: string, displayName: string): Promise<Result<AgentAccount>>
  createToken(agentId: string, req: TokenRequest): Promise<Result<{ tokenId: string; token: string }>>
  revokeToken(agentId: string, tokenId: string, reason: string): Promise<Result<null>>
  pauseToken(agentId: string, tokenId: string, reason: string): Promise<Result<null>>
  resumeToken(agentId: string, tokenId: string): Promise<Result<null>>
}

/** Geriye uyum: yalnız proje eylemleri. */
export type ProjectActions = Pick<Actions, 'createProject' | 'updateProject'>

function build(after: (r: Result<unknown>, opts?: { all?: boolean }) => void): Actions {
  const w =
    <A extends unknown[], T>(fn: (...a: A) => Promise<Result<T>>, opts?: { all?: boolean }) =>
    async (...a: A): Promise<Result<T>> => {
      const r = await fn(...a)
      after(r, opts)
      return r
    }
  return {
    createProject: w((i: ProjectInput) => repo.projects.create(i)),
    updateProject: w((id: string, p: Partial<ProjectInput>) => repo.projects.update(id, p)),
    createIssue: w((i: CreateIssueInput) => repo.issues.create(i)),
    updateIssue: w((id: string, p: IssuePatch) => repo.issues.update(id, p)),
    bulkUpdateIssues: w((ids: string[], p: IssuePatch) => repo.issues.bulk(ids, p)),
    archiveIssue: w((id: string) => repo.issues.archive(id)),
    setWipLimit: w((projectId: string, stateId: string, limit: number | null) => repo.issues.setWipLimit(projectId, stateId, limit)),
    setIssueParent: w((id: string, parent: string | null) => repo.issues.setParent(id, parent)),
    addRelation: w((id: string, t: RelationType, target: string) => repo.issues.addRelation(id, t, target)),
    removeRelation: w((id: string, target: string) => repo.issues.removeRelation(id, target)),
    addIssueComment: w((id: string, text: string) => repo.issues.addComment(id, text)),
    answerQuestion: w((id: string, i: AnswerInput) => repo.questions.answer(id, i)),
    requestClarification: w((id: string, text: string) => repo.questions.clarify(id, text)),
    answerTyped: w((id: string, i: { value: TypedValue; comment?: string }) => repo.questions.answerTyped(id, i)),
    saveQuestionDraft: w((id: string, i: { value: DraftValue | null; comment?: string }) => repo.questions.saveDraft(id, i)),
    addQuestionComment: w((id: string, text: string) => repo.questions.comment(id, text)),
    convertQuestionToDecision: w((id: string) => repo.questions.toDecision(id)),
    acceptDecision: w((id: string, opt: string) => repo.decisions.accept(id, opt)),
    supersedeDecision: w((id: string, i: { title: string; reason: string }) => repo.decisions.supersede(id, i)),
    createSpecFromDecision: w((id: string, i?: { title?: string; body?: string }) => repo.decisions.createSpec(id, i)),
    addDecisionComment: w((id: string, text: string) => repo.decisions.comment(id, text)),
    signSpec: w((id: string, shown: SignShown) => repo.specs.sign(id, shown)),
    requestSpecChange: w((id: string, reason: string) => repo.specs.requestChange(id, reason)),
    rejectSpec: w((id: string, reason: string) => repo.specs.reject(id, reason)),
    addSpecComment: w((id: string, text: string) => repo.specs.comment(id, text)),
    decideApproval: w((id: string, d: 'approved' | 'rejected', note?: string, shown?: SignShown) => repo.approvals.decide(id, d, note, shown)),
    completeExpectation: w((id: string, note: string) => repo.expectations.complete(id, note)),
    markNotificationRead: w((id: string) => repo.notifications.markRead(id)),
    markAllNotificationsRead: w(() => repo.notifications.markAllRead()),
    setCustomerView: w((on: boolean) => repo.auth.setCustomerView(on), { all: true }),
    markReportRead: w((id: string) => repo.planning.markReportRead(id)),
    linkDelivery: w((id: string, ids: string[]) => repo.planning.linkDelivery(id, ids)),
    setWorkPackagePaused: w((id: string, paused: boolean) => repo.planning.setWorkPackagePaused(id, paused)),
    createAgent: w((id: string, name: string) => repo.agents.create(id, name)),
    createToken: w((agent: string, req: TokenRequest) => repo.agents.createToken(agent, req)),
    revokeToken: w((agent: string, token: string, reason: string) => repo.agents.revokeToken(agent, token, reason)),
    pauseToken: w((agent: string, token: string, reason: string) => repo.agents.pauseToken(agent, token, reason)),
    resumeToken: w((agent: string, token: string) => repo.agents.resumeToken(agent, token)),
  }
}

/** http: yazma sonrası (başarı ya da çakışma) sorguları yenile; hata flag'i. `412` önbelleği zaten eskidir: yenilemek şart. */
function httpAfter(qc: QueryClient) {
  return (r: Result<unknown>, opts?: { all?: boolean }) => {
    void qc.invalidateQueries({ predicate: (q) => opts?.all || q.queryKey[0] !== keys.me[0] })
    if (!r.ok && r.status !== 401 && !INLINE.has(r.code)) pushFlag({ channel: 'hata', title: 'İşlem reddedildi', description: r.reason })
  }
}

function useMockActions(): Actions {
  const bump = useMockTick((s) => s.bump)
  return useMemo(() => build(() => bump()), [bump])
}

function useHttpActions(): Actions {
  const qc = useQueryClient()
  return useMemo(() => build(httpAfter(qc)), [qc])
}

export const useActions: () => Actions = DATA_SOURCE === 'http' ? useHttpActions : useMockActions

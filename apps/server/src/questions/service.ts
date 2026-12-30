import { namedScopeAsync } from '../work/named-scope.js'
import type { z } from 'zod'
import type { AcceptDecisionInput, AnswerQuestionInput, CreateCommentInput, CreateQuestionInput, ReplyToQuestionInput, ReportChangeInput, RequestClarificationInput, SaveDraftInput, SupersedeDecisionInput, TypedAnswerInput, WithdrawQuestionInput } from '@tabtab/api-contract'
import {
  buildDecisionFromQuestion,
  canAcceptDecision,
  canAnswer,
  canAnswerTyped,
  canReportChange,
  canSaveDraft,
  summarizeTyped,
  validateQuestionDef,
  validateTypedValue,
  type DraftValue,
  type QuestionKind,
  type QuestionRuleCode,
  type QuestionTypeSpec,
  type RecommendedValue,
  type TypedValue,
  canReplyToQuestion,
  canRequestClarification,
  canSupersede,
  canWithdraw,
  checkLink,
  decideChallenge,
  keyFor,
  questionRuleViolations,
  recommendsSomething,
  sha256Hex,
  type Principal,
  type Question as DQuestion,
} from '@tabtab/domain'
import { proveStep } from '../core/assertion.js'
import type { CoreDeps } from '../core/deps.js'
import { notFound, unwrap, validation } from '../core/errors.js'
import { assertMatch, type IfMatch } from '../core/etag.js'
import { orderLen, type ListExtras } from '../core/listfilter.js'
import { assertCursorShape, type Page } from '../core/paging.js'
import { Scope } from '../core/scope.js'
import type { Written, WriteCtx } from '../core/tx.js'
import { AppError } from '../http/problem.js'
import { resolveParent } from './parent.js'
import type { WorkRepo } from '../work/repo.js'
import { actorLabel, auditDiff, guardProjectWriteAsync, mustProjectAsync, visibilityFor } from '../work/common.js'
import { mapComment } from '../work/mappers.js'
import { CUSTOM_OPTION_LABEL, mapAnswer, mapDecisionAsync, mapQuestionAsync } from './mappers.js'
import { DSORT, QSORT, effectiveStatus, type DecisionRow, type QuestionRepo, type QuestionRow } from './repo.js'

// Sorular, kararlar, yorumlar (T-18; K-14..K-17, K-15a, K-19, K-31). Kurallar domain'dedir (`canAnswer`, `canWithdraw`,
// `buildDecisionFromQuestion`, `canAcceptDecision`, `canSupersede`); burası okur, çağırır, yazar ve denetler.

type QuestionView = Awaited<ReturnType<typeof mapQuestionAsync>>
type DecisionView = Awaited<ReturnType<typeof mapDecisionAsync>>

/** Kısa anahtar (`S-3`, `D-2`) yalnız `project` ile çözülür; proje yoksa `422 ambiguous_key` (§20.3). */
export async function resolveRef(repo: WorkRepo, scope: Scope, ref: string, kind: 'S' | 'D', project?: string): Promise<string> {
  const m = new RegExp(`^${kind}-(\\d+)$`).exec(ref)
  if (!m) return ref
  if (!project) throw new AppError(422, 'ambiguous_key', 'Ambiguous key', 'A short key needs the project parameter.')
  const p = await repo.projectByRef(scope, project)
  if (!p) throw notFound()
  return `${p.code}-${kind}${m[1]}`
}

const ceoSession = (p: Principal): string => {
  // K-1: CEO eylemleri ajan/sistem için oturum sorulmadan 403 (KA-12); yalnız oturumsuz CEO 401.
  if (p.kind !== 'ceo') throw new AppError(403, 'agent_not_allowed', 'Forbidden', 'Only the CEO can perform this action.')
  if (!p.sessionId) throw new AppError(401, 'unauthenticated', 'Unauthenticated', 'A signed-in session is required.')
  return p.sessionId
}

const domainQuestion = async (questions: QuestionRepo, r: QuestionRow): Promise<Pick<DQuestion, 'key' | 'status' | 'options' | 'askedBy' | 'kind' | 'typeSpec'>> => ({
  key: r.key,
  kind: (r.kind ?? 'single') as QuestionKind,
  typeSpec: r.spec_json ? (JSON.parse(r.spec_json) as QuestionTypeSpec) : undefined,
  status: effectiveStatus(r) as DQuestion['status'],
  askedBy: r.asked_by,
  options: (await questions.optionsOf(r.id)).map((o) => ({ id: o.id, label: o.label, pros: o.pros ?? '', cons: o.cons ?? '' })),
})

export class QuestionService {
  constructor(private readonly d: CoreDeps) {
    d.notifications.registerCounter('questions', (p, ids, named) => d.questions.openQuestionCount(ids ? (named ? Scope.of(p).withArchived() : Scope.of(p)).narrow(ids) : Scope.of(p)))
  }

  private get repo(): WorkRepo {
    return this.d.repo
  }

  private get questions(): QuestionRepo {
    return this.d.questions
  }

  /* ===================== okuma ===================== */

  async list(p: Principal, q: ListExtras & { project?: string[] | undefined; status?: string[] | undefined; phase?: string[] | undefined; asker?: string[] | undefined; round?: string | undefined; cursor?: string | undefined; limit?: number | undefined }): Promise<Page<QuestionView>> {
    return this.d.db.readTx(async () => {
      assertCursorShape(q.cursor, orderLen(q.sort, QSORT))
      const { project, ...rest } = q
      const { scope, ids } = await namedScopeAsync(this.repo, p, project)
      const page = await this.questions.listQuestions(scope, { ...rest, projects: ids })
      return { ...page, items: await Promise.all(page.items.map((r) => mapQuestionAsync(this.questions, this.repo, scope, r))) }
    })
  }

  async get(p: Principal, ref: string, project?: string): Promise<{ row: QuestionRow; body: QuestionView }> {
    return this.d.db.readTx(async () => {
      const scope = Scope.of(p).withArchived() // kayıt kimliğiyle açma: CEO arşivliyi görür (REQ-4)
      const row = await this.questions.questionByRef(scope, await resolveRef(this.repo, scope, ref, 'S', project))
      if (!row) throw notFound()
      return { row, body: await mapQuestionAsync(this.questions, this.repo, scope, row) }
    })
  }

  /* ===================== açma (K-15) ===================== */

  async create(ctx: WriteCtx, input: z.infer<typeof CreateQuestionInput>): Promise<Written<{ row: QuestionRow; body: { id: string; key: string }; warnings: QuestionRuleCode[] }>> {
    const { clock, ids, notifications } = this.d
    const { repo, questions } = this
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const project = await mustProjectAsync(repo, scope, input.projectId)
      const id = ids.next('qs')
      const n = await repo.nextCounter(project.id, 'question')
      const now = clock.nowIso()
      const by = actorLabel(ctx.principal)
      // WP-12: tür, sınırlar, öneri, şık-diyagram bağı ve soru turu. Eksikse eski davranış (tek seçim) aynen.
      const kind: QuestionKind = input.kind ?? 'single'
      const opts = input.options ?? []
      unwrap(validateQuestionDef(kind, opts.length, input.spec))
      const warnings = await this.ruleWarnings(ctx.principal, input, opts.length)
      for (const o of opts) if (o.diagram && !await questions.diagramInProject(o.diagram.diagramId, project.id)) throw validation({ path: 'options.diagram', code: 'unknown' })
      const optionIds = opts.map(() => ids.next('qo'))
      let recommended: RecommendedValue | null = null
      if (input.recommended) {
        recommended = this.recommendedOf(kind, optionIds, input.recommended)
        if (recommended.kind !== 'single') unwrap(validateTypedValue(kind, input.spec, optionIds.map((x) => ({ id: x })), recommended))
      }
      // Üst iş kaydı (`relatedTo`): soru bir işe, spec'e ya da diyagrama bağlanır.
      let parent: { kind: string; id: string } | null = null
      if (input.relatedTo) {
        parent = await resolveParent(this.d.db, project.id, input.relatedTo)
        if (!parent) throw validation({ path: 'relatedTo', code: 'not_found' })
      }
      if (input.roundId) await questions.ensureRound(project.id, input.roundId, input.roundTitle ?? input.roundId, by, now)
      const row: QuestionRow = {
        id,
        key: keyFor.question(project.code, n),
        project_id: project.id,
        phase_id: null,
        title: input.title,
        status: 'open',
        visibility: visibilityFor(ctx.principal, undefined),
        created_at: now,
        updated_at: now,
        version: 1,
        archived_at: null,
        created_by: by,
        body: input.body ?? '',
        asked_by: by,
        recommendation: input.recommendation ?? null,
        source: input.source ?? null,
        rollback_cost: input.rollbackCost || null,
        message_id: null,
        withdrawn_reason: null,
        clarification: 0,
        kind,
        spec_json: input.spec && Object.keys(input.spec).length ? JSON.stringify(input.spec) : null,
        recommended_json: recommended ? JSON.stringify(recommended) : null,
        round_id: input.roundId ?? null,
        parent_kind: parent?.kind ?? null,
        parent_id: parent?.id ?? null,
      }
      await questions.insertQuestion(row)
      for (const [i, o] of opts.entries()) await questions.insertOption(optionIds[i]!, id, o, i)
      // K-15: CEO'ya `soru` bildirimi (Sorular kutusu); ajan sorusu `urgent=0`.
      await notifications.notifyAsync({ event: 'question_asked', title: `Yeni soru: ${row.title}`, meta: `${by} · ${row.key}`, projectId: project.id, record: { type: 'question', id, visibility: row.visibility }, toPath: '/sorular', internalTitle: true })
      await tx.audit({ action: 'createQuestion', recordType: 'question', recordId: id, ...auditDiff(null, { key: row.key, title: row.title, askedBy: by, options: opts.length, kind, roundId: input.roundId ?? null }), summary: `Soru açıldı: ${row.key}` })
      return { row: (await questions.rawQuestion(id))!, body: { id, key: row.key }, warnings }
    })
  }

  /**
   * spec-0042: yalnız ajan sorusu denetlenir. Kip soruyu yazan işlemin içinde okunur. `reject`te fırlatılan hata işlemi geri alır;
   * metinler sabittir, ajan girdisi taşımaz.
   */
  private async ruleWarnings(p: Principal, input: z.infer<typeof CreateQuestionInput>, optionCount: number): Promise<QuestionRuleCode[]> {
    if (p.kind !== 'agent') return []
    const broken = questionRuleViolations({ ...input, hasRecommended: recommendsSomething(input.recommended), explicitSingle: input.kind === 'single', optionCount })
    if (!broken.length) return broken
    const agent = (await this.d.db.get('SELECT question_rules FROM agent WHERE id = ?', [p.agentId])) as { question_rules: string } | undefined
    if (agent?.question_rules !== 'reject') return broken
    throw new AppError(422, 'validation_failed', `Question rules not met: ${broken.join(', ')}`, 'Question rules not met.', { subcode: broken[0] })
  }

  /* ===================== cevap (K-14) ===================== */

  async answer(ctx: WriteCtx, ref: string, input: z.infer<typeof AnswerQuestionInput>, match: IfMatch): Promise<Written<{ row: QuestionRow; body: QuestionView }>> {
    const { clock, notifications } = this.d
    const { questions, repo } = this
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const cur = await questions.questionByRef(scope.forWriteGuard(), ref)
      if (!cur) throw notFound()
      await guardProjectWriteAsync(repo, cur)
      assertMatch(match, cur)
      // CB-4: tipli soru yalnız CEO'nun kendi metniyle (custom, boş değil, optionId yok) bu yoldan cevaplanır; tipli değer satırı yazılmaz.
      const typed = (cur.kind ?? 'single') !== 'single'
      if (typed && (input.optionId != null || !input.custom?.trim())) throw validation({ path: 'kind', code: 'use_typed_answer' })
      unwrap(canAnswer(await domainQuestion(this.questions, cur), { optionId: input.optionId ?? null, ...(input.custom !== undefined ? { custom: input.custom } : {}), ...(input.comment !== undefined ? { comment: input.comment } : {}) }, ctx.principal))
      const now = clock.nowIso()
      // Cevap sırası küresel sayaçtan, aynı işlemde (§20.9 C-3); cevap bir kez yazılır (TR-5 `question_answer_once`).
      const seq = await repo.nextCounter('*', 'answer')
      await questions.insertAnswer({ questionId: cur.id, seq, optionId: input.optionId ?? null, custom: input.custom ?? null, comment: input.comment ?? null, at: now })
      if (typed) await questions.deleteDraft(cur.id)
      await questions.update('question', cur.id, { status: 'answered', clarification: 0 }, now, cur.version)
      await notifications.markRecordReadAsync('question', cur.id, ['soru'])
      await notifications.notifyAsync({ event: 'info', title: `Cevaplandı: ${cur.title}`, meta: cur.key, projectId: cur.project_id, record: { type: 'question', id: cur.id, visibility: cur.visibility }, toPath: '/sorular', internalTitle: true })
      const row = (await questions.rawQuestion(cur.id))!
      await tx.audit({
        action: 'answerQuestion',
        recordType: 'question',
        recordId: cur.id,
        ...auditDiff({ status: effectiveStatus(cur) }, { status: 'answered', optionId: input.optionId ?? null, customHash: input.custom ? sha256Hex(input.custom) : null, answerSeq: seq }),
        summary: `${cur.key} cevaplandı`,
      })
      return { row, body: await mapQuestionAsync(questions, repo, scope, row) }
    })
  }

  /**
   * WP-12: tipli cevap (çoklu seçim, evet/hayır, sıralama, sayı, tarih, metin). `question_answer` satırı yine yazılır (sıra, "bir kez");
   * değer `question_typed_answer`da, insan okur özeti `custom`dadır. CEO'nun taslağı silinir.
   */
  async answerTyped(ctx: WriteCtx, ref: string, input: z.infer<typeof TypedAnswerInput>, match: IfMatch): Promise<Written<{ row: QuestionRow; body: QuestionView }>> {
    const { clock, notifications } = this.d
    const { questions, repo } = this
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const cur = await questions.questionByRef(scope.forWriteGuard(), ref)
      if (!cur) throw notFound()
      await guardProjectWriteAsync(repo, cur)
      assertMatch(match, cur)
      const dq = await domainQuestion(this.questions, cur)
      unwrap(canAnswerTyped(dq, input.value as TypedValue, ctx.principal))
      const now = clock.nowIso()
      const seq = await repo.nextCounter('*', 'answer')
      const summary = summarizeTyped(input.value as TypedValue, dq.options, dq.typeSpec)
      await questions.insertAnswer({ questionId: cur.id, seq, optionId: null, custom: summary, comment: input.comment ?? null, at: now })
      await questions.insertAnswerValue(cur.id, JSON.stringify(input.value))
      await questions.deleteDraft(cur.id)
      await questions.update('question', cur.id, { status: 'answered', clarification: 0 }, now, cur.version)
      await notifications.markRecordReadAsync('question', cur.id, ['soru'])
      await notifications.notifyAsync({ event: 'info', title: `Cevaplandı: ${cur.title}`, meta: cur.key, projectId: cur.project_id, record: { type: 'question', id: cur.id, visibility: cur.visibility }, toPath: '/sorular', internalTitle: true })
      const row = (await questions.rawQuestion(cur.id))!
      await tx.audit({
        action: 'answerQuestion',
        recordType: 'question',
        recordId: cur.id,
        ...auditDiff({ status: effectiveStatus(cur) }, { status: 'answered', kind: dq.kind ?? 'single', valueHash: sha256Hex(JSON.stringify(input.value)), answerSeq: seq }),
        summary: `${cur.key} cevaplandı`,
      })
      return { row, body: await mapQuestionAsync(questions, repo, scope, row) }
    })
  }

  /** CEO yarım cevabı (tur ortasında) taslak olarak saklar; ajan akışına girmez, soru değişmez (sürüm artmaz). */
  async saveDraft(ctx: WriteCtx, ref: string, input: z.infer<typeof SaveDraftInput>): Promise<Written<{ row: QuestionRow; body: QuestionView }>> {
    const { clock } = this.d
    const { questions, repo } = this
    return this.d.uow.writeAsync(ctx, async () => {
      const scope = Scope.of(ctx.principal)
      const cur = await questions.questionByRef(scope.forWriteGuard(), ref)
      if (!cur) throw notFound()
      await guardProjectWriteAsync(repo, cur)
      unwrap(canSaveDraft(await domainQuestion(this.questions, cur), input.value as DraftValue | null, ctx.principal))
      const comment = input.comment ?? ''
      if (input.value === null && !comment.trim()) await questions.deleteDraft(cur.id)
      else await questions.upsertDraft(cur.id, input.value === null ? null : JSON.stringify(input.value), comment, clock.nowIso())
      return { row: cur, body: await mapQuestionAsync(questions, repo, scope, cur) }
    })
  }

  /**
   * "Cevabınla değiştirdim" (F-63): ajan, cevaplanmış soru için işlediği değişikliği ve bağlı kayıtların fark özetini yazar;
   * CEO sorunun sayfasında cevabın altında görür, bildirim alır. Ajan cevabı değiştiremez.
   */
  async reportChange(ctx: WriteCtx, ref: string, input: z.infer<typeof ReportChangeInput>): Promise<Written<{ row: QuestionRow; body: QuestionView; reportId: string }>> {
    const { clock, ids, notifications } = this.d
    const { questions, repo } = this
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const cur = await questions.questionByRef(scope.forWriteGuard(), ref)
      if (!cur) throw notFound()
      await guardProjectWriteAsync(repo, cur)
      unwrap(canReportChange({ key: cur.key, status: effectiveStatus(cur) as DQuestion['status'] }, input.summary, ctx.principal))
      const now = clock.nowIso()
      const reportId = ids.next('qc')
      const by = actorLabel(ctx.principal)
      await questions.insertChange({ id: reportId, questionId: cur.id, by, summary: input.summary, changesJson: JSON.stringify(input.changes ?? []), at: now })
      await questions.update('question', cur.id, {}, now, cur.version)
      await notifications.notifyAsync({ event: 'info', title: `Cevabınla değiştirdim: ${cur.title}`, meta: `${by} · ${cur.key}`, projectId: cur.project_id, record: { type: 'question', id: cur.id, visibility: cur.visibility }, toPath: '/sorular', internalTitle: true })
      const row = (await questions.rawQuestion(cur.id))!
      await tx.audit({
        action: 'reportChangeFromAnswer',
        recordType: 'question',
        recordId: cur.id,
        ...auditDiff(null, { reportId, summaryHash: sha256Hex(input.summary), entries: (input.changes ?? []).map((c) => `${c.type}:${c.ref}`) }),
        summary: `${cur.key} cevabından doğan değişiklik bildirildi`,
      })
      return { row, body: await mapQuestionAsync(questions, repo, scope, row), reportId }
    })
  }

  /** Öneri girdisi (0 tabanlı şık sırası) -> tipli öneri değeri (şık kimlikleriyle). */
  private recommendedOf(kind: QuestionKind, optionIds: string[], r: NonNullable<z.infer<typeof CreateQuestionInput>['recommended']>): RecommendedValue {
    const mismatch = (): never => {
      throw validation({ path: 'recommended', code: 'mismatch' })
    }
    const pick = (): string[] => (r.options ?? []).map((i) => optionIds[i] ?? mismatch())
    switch (kind) {
      case 'single': {
        const ids = pick()
        return ids.length === 1 ? { kind: 'single', optionId: ids[0]! } : mismatch()
      }
      case 'multi':
        return r.options ? { kind: 'multi', optionIds: pick() } : mismatch()
      case 'ranking':
        return r.options ? { kind: 'ranking', optionIds: pick() } : mismatch()
      case 'yesno':
        return r.yes !== undefined ? { kind: 'yesno', value: r.yes } : mismatch()
      case 'number':
        return r.number !== undefined ? { kind: 'number', value: r.number } : mismatch()
      case 'date':
        return r.date !== undefined ? { kind: 'date', value: r.date } : mismatch()
      case 'text':
        return mismatch()
    }
  }

  /* ===================== netleştirme (spec-0005) ===================== */

  /**
   * CEO cevap vermek yerine netleştirme ister: soru `open` kalır (`clarification_requested`), CEO metni yorum dizisine (iç) ve
   * ajan akışına (`get_answers_since`, `kind: "clarification"`) yazılır; CEO'nun bekleyen-soru sayacı düşer (top ajandadır).
   */
  async requestClarification(ctx: WriteCtx, ref: string, input: z.infer<typeof RequestClarificationInput>, match: IfMatch): Promise<Written<{ row: QuestionRow; body: QuestionView }>> {
    const { clock, ids, notifications } = this.d
    const { questions, repo } = this
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const cur = await questions.questionByRef(scope.forWriteGuard(), ref)
      if (!cur) throw notFound()
      await guardProjectWriteAsync(repo, cur)
      assertMatch(match, cur)
      unwrap(canRequestClarification(await domainQuestion(this.questions, cur), input.text, ctx.principal))
      const now = clock.nowIso()
      const commentId = ids.next('cm')
      await repo.insertComment({ id: commentId, record_type: 'question', record_id: cur.id, author: 'ceo', text: input.text, at: now, visibility: 'internal' })
      const seq = await repo.nextCounter('*', 'answer')
      await questions.insertClarification({ seq, questionId: cur.id, commentId, at: now })
      await questions.update('question', cur.id, { clarification: 1 }, now, cur.version)
      await notifications.markRecordReadAsync('question', cur.id, ['soru'])
      const row = (await questions.rawQuestion(cur.id))!
      await tx.audit({
        action: 'requestClarification',
        recordType: 'question',
        recordId: cur.id,
        ...auditDiff({ status: effectiveStatus(cur) }, { status: 'clarification_requested', textHash: sha256Hex(input.text), seq }),
        summary: `${cur.key} için netleştirme istendi`,
      })
      return { row, body: await mapQuestionAsync(questions, repo, scope, row) }
    })
  }

  /**
   * Ajan netleştirmeyi yorumla yanıtlar (isteğe bağlı şık/öneri revizyonuyla). Soru yeniden `open` olur ve CEO'ya yeniden
   * "cevap bekliyor" bildirimi gider. Ajan cevaplayamaz ya da kapatamaz (K-14); yorum her zaman iç.
   */
  async reply(ctx: WriteCtx, ref: string, input: z.infer<typeof ReplyToQuestionInput>): Promise<Written<{ row: QuestionRow; body: QuestionView; commentId: string }>> {
    const { clock, ids, notifications } = this.d
    const { questions, repo } = this
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const cur = await questions.questionByRef(scope.forWriteGuard(), ref)
      if (!cur) throw notFound()
      await guardProjectWriteAsync(repo, cur)
      unwrap(canReplyToQuestion(await domainQuestion(this.questions, cur), input.text, ctx.principal))
      const now = clock.nowIso()
      const commentId = ids.next('cm')
      await repo.insertComment({ id: commentId, record_type: 'question', record_id: cur.id, author: actorLabel(ctx.principal), text: input.text, at: now, visibility: 'internal' })
      if (input.options) await questions.replaceOptions(cur.id, input.options.map((o) => ({ id: ids.next('qo'), ...o })))
      await questions.update('question', cur.id, { clarification: 0, ...(input.recommendation !== undefined ? { recommendation: input.recommendation } : {}) }, now, cur.version)
      await notifications.notifyAsync({ event: 'question_asked', title: `Netleştirme yanıtı: ${cur.title}`, meta: `${actorLabel(ctx.principal)} · ${cur.key}`, projectId: cur.project_id, record: { type: 'question', id: cur.id, visibility: cur.visibility }, toPath: '/sorular', internalTitle: true })
      const row = (await questions.rawQuestion(cur.id))!
      await tx.audit({
        action: 'replyToQuestion',
        recordType: 'question',
        recordId: cur.id,
        ...auditDiff({ status: 'clarification_requested' }, { status: 'open', commentId, textHash: sha256Hex(input.text), optionsRevised: Boolean(input.options), recommendationRevised: input.recommendation !== undefined }),
        summary: `${cur.key} netleştirmesi yanıtlandı`,
      })
      return { row, body: await mapQuestionAsync(questions, repo, scope, row), commentId }
    })
  }

  /* ===================== geri çekme (K-15a) ===================== */

  async withdraw(ctx: WriteCtx, ref: string, input: z.infer<typeof WithdrawQuestionInput>, match: IfMatch): Promise<Written<{ row: QuestionRow; body: QuestionView }>> {
    const { clock, notifications } = this.d
    const { questions, repo } = this
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const cur = await questions.questionByRef(scope.forWriteGuard(), ref)
      if (!cur) throw notFound()
      await guardProjectWriteAsync(repo, cur)
      unwrap(canWithdraw(await domainQuestion(this.questions, cur), input.reason, ctx.principal))
      assertMatch(match, cur)
      await questions.update('question', cur.id, { status: 'withdrawn', withdrawn_reason: input.reason, clarification: 0 }, clock.nowIso(), cur.version)
      await notifications.markRecordReadAsync('question', cur.id, ['soru'])
      const row = (await questions.rawQuestion(cur.id))!
      await tx.audit({ action: 'withdrawQuestion', recordType: 'question', recordId: cur.id, ...auditDiff({ status: effectiveStatus(cur) }, { status: 'withdrawn', reasonHash: sha256Hex(input.reason) }), summary: `${cur.key} geri çekildi` })
      return { row, body: await mapQuestionAsync(questions, repo, scope, row) }
    })
  }

  /* ===================== sorudan karar (K-16) ===================== */

  async toDecision(ctx: WriteCtx, ref: string, match: IfMatch): Promise<Written<{ row: DecisionRow; body: DecisionView }>> {
    const { clock, ids } = this.d
    const { questions, repo } = this
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const q = await questions.questionByRef(scope.forWriteGuard(), ref)
      if (!q) throw notFound()
      await guardProjectWriteAsync(repo, q)
      assertMatch(match, q)
      const project = (await repo.projectByRef(Scope.of({ kind: 'system', job: 'to-decision' }), q.project_id))!
      const answer = await questions.answerOf(q.id)
      const options = await questions.optionsOf(q.id)
      const now = clock.nowIso()
      const domainQ = {
        id: q.id,
        key: q.key,
        title: q.title,
        status: q.status,
        projectId: q.project_id,
        phaseId: q.phase_id,
        visibility: q.visibility,
        body: q.body,
        options: options.map((o) => ({ id: o.id, label: o.label, pros: o.pros ?? '', cons: o.cons ?? '' })),
        answer: answer ? { ...mapAnswer(answer) } : null,
      } as unknown as DQuestion
      const n = await repo.nextCounter(q.project_id, 'decision')
      const built = unwrap(buildDecisionFromQuestion(domainQ, ctx.principal, n, now))
      const id = ids.next('dc')
      const optMap = new Map<string, string>()
      const row: DecisionRow = {
        id,
        key: keyFor.decision(project.code, n),
        project_id: q.project_id,
        phase_id: q.phase_id,
        title: built.decision.title,
        status: 'proposed',
        visibility: q.visibility,
        created_at: now,
        updated_at: now,
        version: 1,
        archived_at: null,
        created_by: actorLabel(ctx.principal),
        context: q.body,
        chosen_option_id: null,
        superseded_by: null,
        question_id: q.id,
      }
      await questions.insertDecision(row)
      // Ölçütler şık artı/eksilerinden (şıklar aynen taşınır); "Hiçbiri" cevabı `Özel karar` şıkkı olarak eklenir.
      for (const [i, o] of options.entries()) {
        const oid = ids.next('do')
        optMap.set(o.id, oid)
        await questions.insertDecisionOption(oid, id, { label: o.label, pros: o.pros, cons: o.cons }, i)
      }
      let chosen = built.decision.chosenOptionId
      if (chosen === 'ozel') {
        const oid = ids.next('do')
        await questions.insertDecisionOption(oid, id, { label: CUSTOM_OPTION_LABEL, pros: answer?.custom ?? '', cons: null }, options.length)
        chosen = oid
      } else if (chosen) chosen = optMap.get(chosen) ?? null
      await questions.update('decision', id, { chosen_option_id: chosen }, now)
      // answers bağı (§20.9 C-19): servis yazar, uç yazmaz.
      unwrap(checkLink('question', 'decision', 'answers'))
      await repo.insertLink2(ids.next('lk'), 'question', q.id, 'decision', id, 'answers', actorLabel(ctx.principal), now)
      await questions.update('question', q.id, { status: 'converted' }, now, q.version)
      await tx.audit({ action: 'convertQuestionToDecision', recordType: 'question', recordId: q.id, ...auditDiff({ status: 'answered' }, { status: 'converted', decisionId: id, decisionKey: row.key }), summary: `${q.key} karara dönüştürüldü (${row.key})` })
      const fresh = (await questions.rawDecision(id))!
      return { row: fresh, body: await mapDecisionAsync(questions, repo, scope, fresh) }
    })
  }

  /* ===================== cevap imleci (§20.9 C-3) ===================== */

  /** `since` verilirse `seq > since` (imleç yazmaz); verilmezse `agent_cursor.last_seq`. */
  async answersSince(p: Principal, since: number | undefined): Promise<{ items: Array<{ questionId: string; key: string; kind: 'answer' | 'clarification'; answer: { optionId: string | null; custom?: string; comment: string; value?: TypedValue }; at: string; seq: number }>; cursor: number }> {
    return this.d.db.readTx(async () => {
      const scope = Scope.of(p)
      const from = since ?? (p.kind === 'agent' ? await this.questions.agentCursor(p.agentId) : 0)
      const rows = await this.questions.answersSince(scope, from, 200)
      const cursor = rows.length ? rows[rows.length - 1]!.seq : from
      return {
        items: rows.map((r) => ({ questionId: r.question_id, key: r.key, kind: r.kind, answer: { optionId: r.option_id, ...(r.custom !== null ? { custom: r.custom } : {}), comment: r.comment ?? '', ...(r.value_json ? { value: JSON.parse(r.value_json) as TypedValue } : {}) }, at: r.at, seq: r.seq })),
        cursor,
      }
    })
  }

  /** İmleç yalnız ack ile ilerler; geri gitmez; mevcut en büyük seq'i aşamaz (gelecek cevapları atlamasın). */
  async ack(p: Principal, upTo: number): Promise<{ cursor: number }> {
    if (p.kind !== 'agent') return { cursor: 0 }
    return (await this.d.uow.writeAsync({ principal: p, requestId: null }, async () => ({ cursor: await this.questions.ackCursor(p.agentId, Math.min(upTo, await this.questions.maxAnswerSeq())) }))).value
  }
}

export class DecisionService {
  constructor(private readonly d: CoreDeps) {
    // `/sign/options` konusu `decision` (§20.11): kabul ve yerini alma, challenge `tabtab-decide-v1`.
    d.sign.register('decision', (req) => this.signSubject(req))
  }

  private get repo(): WorkRepo {
    return this.d.repo
  }

  private get questions(): QuestionRepo {
    return this.d.questions
  }

  async list(p: Principal, q: ListExtras & { project?: string[] | undefined; status?: string[] | undefined; cursor?: string | undefined; limit?: number | undefined }): Promise<Page<DecisionView>> {
    return this.d.db.readTx(async () => {
      assertCursorShape(q.cursor, orderLen(q.sort, DSORT))
      const { project, ...rest } = q
      const { scope, ids } = await namedScopeAsync(this.repo, p, project)
      const page = await this.questions.listDecisions(scope, { ...rest, projects: ids })
      return { ...page, items: await Promise.all(page.items.map((r) => mapDecisionAsync(this.questions, this.repo, scope, r))) }
    })
  }

  async get(p: Principal, ref: string, project?: string): Promise<{ row: DecisionRow; body: DecisionView }> {
    return this.d.db.readTx(async () => {
      const scope = Scope.of(p).withArchived()
      const row = await this.questions.decisionByRef(scope, await resolveRef(this.repo, scope, ref, 'D', project))
      if (!row) throw notFound()
      return { row, body: await mapDecisionAsync(this.questions, this.repo, scope, row) }
    })
  }

  private async optionsOf(row: DecisionRow) {
    return (await this.questions.decisionOptions(row.id)).map((o) => ({ id: o.id, label: o.label, summary: '' }))
  }

  private async signSubject(req: { subjectId: string; bind?: Record<string, unknown> | undefined }) {
    const sys = Scope.of({ kind: 'system', job: 'sign-options' })
    const row = await this.questions.decisionByRef(sys, req.subjectId)
    if (!row) throw notFound()
    await this.repo.guardProjectWrite(row.project_id) // arşivli projede nonce üretilmeden 409 (K-2)
    const bind = req.bind as { action?: string; optionId?: string; title?: string; context?: string; options?: unknown } | undefined
    const ceo = { kind: 'ceo', sessionId: '', customerView: false } as const
    if (bind?.action === 'accept' && typeof bind.optionId === 'string') {
      unwrap(canAcceptDecision({ key: row.key, status: row.status, options: await this.optionsOf(row) }, bind.optionId, ceo, true))
      return { subjectId: row.id, bind: { action: 'accept', optionId: bind.optionId }, challenge: (nonce: string) => decideChallenge({ decisionId: row.id, action: 'accept', optionId: bind.optionId!, nonce }) }
    }
    if (bind?.action === 'supersede' && typeof bind.title === 'string') {
      unwrap(canSupersede({ key: row.key, status: row.status }, { title: bind.title, reason: String(bind.context ?? '') }, ceo, true))
      const next = { title: bind.title, context: bind.context, options: bind.options }
      return { subjectId: row.id, bind: { action: 'supersede', title: bind.title, context: bind.context, options: bind.options } as Record<string, unknown>, challenge: (nonce: string) => decideChallenge({ decisionId: row.id, action: 'supersede', newDecision: next, nonce }) }
    }
    throw validation({ path: 'bind', code: 'required' })
  }

  /* ===================== kabul (K-17, SP-10: C+W) ===================== */

  async accept(ctx: WriteCtx, ref: string, input: z.infer<typeof AcceptDecisionInput>, match: IfMatch): Promise<Written<{ row: DecisionRow; body: DecisionView }>> {
    const { clock } = this.d
    const { questions, repo } = this
    const scope = Scope.of(ctx.principal)
    const sessionId = ceoSession(ctx.principal)
    const check = async (): Promise<DecisionRow> => {
      const cur = await questions.decisionByRef(scope.forWriteGuard(), ref)
      if (!cur) throw notFound()
      await guardProjectWriteAsync(repo, cur)
      assertMatch(match, cur)
      unwrap(canAcceptDecision({ key: cur.key, status: cur.status, options: await this.optionsOf(cur) }, input.optionId, ctx.principal, true))
      return cur
    }
    const pre = await check()
    const proof = await proveStep({
      require: false,
      assertion: input.assertion,
      nonce: input.nonce,
      verify: (assertion, nonce) =>
        this.d.identity.verifyBound({ sessionId, nonce, subjectType: 'decision', subjectId: pre.id, recompute: (n) => decideChallenge({ decisionId: pre.id, action: 'accept', optionId: input.optionId, nonce: n }), assertion }),
    })
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await check()
      // Yazma koşulu: passkey etkin.
      if (proof.method === 'passkey' && !(await this.d.identity.isKnownCredential(proof.credentialId))) throw new AppError(422, 'assertion_invalid', 'Assertion invalid', 'The passkey assertion could not be verified.')
      await questions.update('decision', cur.id, { status: 'accepted', chosen_option_id: input.optionId }, clock.nowIso(), cur.version)
      const row = (await questions.rawDecision(cur.id))!
      await tx.audit({ action: 'acceptDecision', recordType: 'decision', recordId: cur.id, ...auditDiff({ status: 'proposed', chosenOptionId: cur.chosen_option_id }, { status: 'accepted', chosenOptionId: input.optionId }), summary: `${cur.key} kabul edildi` }, { anchor: true })
      return { row, body: await mapDecisionAsync(questions, repo, scope, row) }
    }, { critical: true, ...(proof.method === 'passkey' ? { cls: 'guvenlik' as const } : {}) })
  }

  /* ===================== yerini alma (K-17, SP-10: C+W) ===================== */

  async supersede(ctx: WriteCtx, ref: string, input: z.infer<typeof SupersedeDecisionInput>, match: IfMatch): Promise<Written<{ row: DecisionRow; body: DecisionView }>> {
    const { clock, ids } = this.d
    const { questions, repo } = this
    const scope = Scope.of(ctx.principal)
    const sessionId = ceoSession(ctx.principal)
    const check = async (): Promise<DecisionRow> => {
      const cur = await questions.decisionByRef(scope.forWriteGuard(), ref)
      if (!cur) throw notFound()
      await guardProjectWriteAsync(repo, cur)
      assertMatch(match, cur)
      unwrap(canSupersede({ key: cur.key, status: cur.status }, { title: input.title, reason: input.context }, ctx.principal, true))
      return cur
    }
    const pre = await check()
    const next = { title: input.title, context: input.context, options: input.options }
    const proof = await proveStep({
      require: false,
      assertion: input.assertion,
      nonce: input.nonce,
      verify: (assertion, nonce) => this.d.identity.verifyBound({ sessionId, nonce, subjectType: 'decision', subjectId: pre.id, recompute: (n) => decideChallenge({ decisionId: pre.id, action: 'supersede', newDecision: next, nonce: n }), assertion }),
    })
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await check()
      // Yazma koşulu: passkey etkin.
      if (proof.method === 'passkey' && !(await this.d.identity.isKnownCredential(proof.credentialId))) throw new AppError(422, 'assertion_invalid', 'Assertion invalid', 'The passkey assertion could not be verified.')
      const project = (await repo.projectByRef(Scope.of({ kind: 'system', job: 'supersede' }), cur.project_id))!
      const now = clock.nowIso()
      const n = await repo.nextCounter(cur.project_id, 'decision')
      const id = ids.next('dc')
      await questions.insertDecision({
        id,
        key: keyFor.decision(project.code, n),
        project_id: cur.project_id,
        phase_id: cur.phase_id,
        title: input.title,
        status: 'proposed',
        visibility: cur.visibility,
        created_at: now,
        updated_at: now,
        version: 1,
        archived_at: null,
        created_by: actorLabel(ctx.principal),
        context: input.context,
        chosen_option_id: null,
        superseded_by: null,
        question_id: null,
      })
      for (const [i, o] of input.options.entries()) await questions.insertDecisionOption(ids.next('do'), id, { label: o.label, pros: o.summary, cons: null }, i)
      await questions.update('decision', cur.id, { status: 'superseded', superseded_by: id }, now, cur.version)
      unwrap(checkLink('decision', 'decision', 'supersedes'))
      await repo.insertLink2(ids.next('lk'), 'decision', id, 'decision', cur.id, 'supersedes', actorLabel(ctx.principal), now)
      const row = (await questions.rawDecision(id))!
      await tx.audit({ action: 'supersedeDecision', recordType: 'decision', recordId: cur.id, ...auditDiff({ status: 'accepted' }, { status: 'superseded', supersededBy: row.key }), summary: `${cur.key} yerini ${row.key} aldı` }, { anchor: true })
      return { row, body: await mapDecisionAsync(questions, repo, scope, row) }
    }, { critical: true, ...(proof.method === 'passkey' ? { cls: 'guvenlik' as const } : {}) })
  }
}

/** Soru, karar ve spec yorumu (K-19): kayıt var ve principal görebiliyor; ajan yorumu iç (§20.7). */
export class CommentService {
  constructor(private readonly d: CoreDeps) {}

  private get repo(): WorkRepo {
    return this.d.repo
  }

  private get questions(): QuestionRepo {
    return this.d.questions
  }

  private get specs() {
    return this.d.specs
  }

  async add(ctx: WriteCtx, type: 'question' | 'decision' | 'spec', ref: string, input: z.infer<typeof CreateCommentInput>): Promise<Written<ReturnType<typeof mapComment>>> {
    const { clock, ids } = this.d
    const { repo, questions, specs } = this
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const ws = scope.forWriteGuard()
      const rec = type === 'question' ? await questions.questionByRef(ws, ref) : type === 'decision' ? await questions.decisionByRef(ws, ref) : await specs.specByRef(ws, ref)
      if (!rec) throw notFound()
      await guardProjectWriteAsync(repo, rec)
      const visibility = ctx.principal.kind === 'agent' || input.visibility === 'internal' ? 'internal' : rec.visibility
      const row = { id: ids.next('cm'), record_type: type, record_id: rec.id, author: actorLabel(ctx.principal), text: input.text, at: clock.nowIso(), visibility } as const
      await repo.insertComment(row)
      await tx.audit({ action: 'addComment', recordType: type, recordId: rec.id, after: JSON.stringify({ commentId: row.id, textHash: sha256Hex(input.text) }), summary: `${rec.key} için yorum eklendi` })
      return mapComment(row)
    })
  }
}

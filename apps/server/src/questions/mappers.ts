import type { ChangeReport, DraftValue, QuestionKind, QuestionTypeSpec, RecommendedValue, TypedValue } from '@tabtab/domain'
import type { Scope } from '../core/scope.js'
import type { Async } from '../db/async.js'
import type { WorkRepo } from '../work/repo.js'
import { mapComment } from '../work/mappers.js'
import { effectiveStatus, type AnswerRow, type DecisionRow, type OptionRow, type QuestionRepo, type QuestionRow } from './repo.js'

// Satır -> yanıt (§20.9 C-30). Soru ve karar domain biçimini korur (tip eşitlik testi); sunucuya özgü ek alanlar
// (`recommendation`, `source`, `withdrawnReason`, `answerSeq`, `description`) yanıtta EK alan olarak döner, sözleşme şemasını bozmaz.

const base = (r: { id: string; key: string; title: string; phase_id: string | null; project_id: string; visibility: string; created_at: string; updated_at: string; version: number }) => ({
  id: r.id,
  key: r.key,
  title: r.title,
  phaseId: r.phase_id,
  projectId: r.project_id,
  visibility: r.visibility as 'internal' | 'customer',
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  rowVersion: r.version,
})

const parse = <T>(json: string | null): T | null => {
  if (!json) return null
  try {
    return JSON.parse(json) as T
  } catch {
    return null
  }
}

export const mapOption = (o: OptionRow) => ({
  id: o.id,
  label: o.label,
  pros: o.pros ?? '',
  cons: o.cons ?? '',
  ...(o.diagram_id ? { diagram: { diagramId: o.diagram_id, nodeIds: parse<string[]>(o.diagram_nodes) ?? [] } } : {}),
})

export function mapAnswer(a: AnswerRow, valueJson?: string | null) {
  const value = parse<TypedValue>(valueJson ?? null)
  return { optionId: a.option_id, ...(a.custom !== null ? { custom: a.custom } : {}), comment: a.comment ?? '', by: 'ceo' as const, at: a.at, ...(value ? { value } : {}) }
}

export function mapQuestion(repo: QuestionRepo, work: WorkRepo, scope: Scope, r: QuestionRow) {
  const answer = repo.answerOf(r.id)
  return questionView(r, {
    answer,
    // CEO'nun yarım cevabı yalnız CEO'ya görünür (ajan akışına sızmaz).
    draft: scope.principal.kind === 'ceo' ? repo.draftOf(r.id) : null,
    changes: repo.changesOf(r.id),
    options: repo.optionsOf(r.id),
    answerValue: answer ? repo.answerValueOf(r.id) : null,
    comments: work.commentsOf(scope, 'question', r.id),
    decisionId: repo.decisionIdOf(r.id),
    roundTitle: r.round_id ? repo.roundTitle(r.project_id, r.round_id) : null,
  })
}

export async function mapQuestionAsync(repo: Async<QuestionRepo>, work: Async<WorkRepo>, scope: Scope, r: QuestionRow) {
  const answer = await repo.answerOf(r.id)
  return questionView(r, {
    answer,
    draft: scope.principal.kind === 'ceo' ? await repo.draftOf(r.id) : null,
    changes: await repo.changesOf(r.id),
    options: await repo.optionsOf(r.id),
    answerValue: answer ? await repo.answerValueOf(r.id) : null,
    comments: await work.commentsOf(scope, 'question', r.id),
    decisionId: await repo.decisionIdOf(r.id),
    roundTitle: r.round_id ? await repo.roundTitle(r.project_id, r.round_id) : null,
  })
}

interface QuestionParts {
  answer: ReturnType<QuestionRepo['answerOf']>
  draft: ReturnType<QuestionRepo['draftOf']>
  changes: ReturnType<QuestionRepo['changesOf']>
  options: OptionRow[]
  answerValue: ReturnType<QuestionRepo['answerValueOf']>
  comments: ReturnType<WorkRepo['commentsOf']>
  decisionId: ReturnType<QuestionRepo['decisionIdOf']>
  roundTitle: ReturnType<QuestionRepo['roundTitle']>
}

function questionView(r: QuestionRow, x: QuestionParts) {
  const { answer, draft } = x
  const recommended = parse<RecommendedValue>(r.recommended_json ?? null)
  const spec = parse<QuestionTypeSpec>(r.spec_json ?? null)
  const reports: ChangeReport[] = x.changes.map((c) => ({ id: c.id, by: c.by, at: c.at, summary: c.summary, changes: parse<ChangeReport['changes']>(c.changes_json) ?? [] }))
  return {
    ...base(r),
    status: effectiveStatus(r),
    askedBy: r.asked_by,
    body: r.body,
    options: x.options.map(mapOption),
    recommendedOptionId: recommended?.kind === 'single' ? recommended.optionId : (null as string | null),
    answer: answer ? mapAnswer(answer, x.answerValue) : null,
    comments: x.comments.map((c) => ({ ...mapComment(c), visibility: c.visibility })),
    roundId: r.round_id ?? null,
    decisionId: x.decisionId,
    recommendation: r.recommendation,
    source: r.source,
    withdrawnReason: r.withdrawn_reason,
    ...(answer ? { answerSeq: answer.seq } : {}),
    kind: (r.kind ?? 'single') as QuestionKind,
    ...(spec ? { typeSpec: spec } : {}),
    recommendedValue: recommended,
    roundTitle: x.roundTitle,
    draft: draft ? { value: parse<DraftValue>(draft.value_json), comment: draft.comment, at: draft.at } : null,
    ...(reports.length ? { changeReports: reports } : {}),
  }
}

/** Özel karar seçeneğinin etiketi (soru "Hiçbiri, şöyle olsun" ile cevaplanınca eklenir). */
export const CUSTOM_OPTION_LABEL = 'Özel karar'

/** `cons = NULL`: yalnız özet taşıyan şık (özel karar, yerini alma); özet `pros` sütunundadır. Aksi halde artı/eksi metni. */
export const optionSummary = (o: OptionRow): string => (o.cons === null ? (o.pros ?? '') : [o.pros ? `Artı: ${o.pros}.` : '', o.cons ? `Eksi: ${o.cons}.` : ''].filter(Boolean).join(' '))

export function mapDecision(repo: QuestionRepo, work: WorkRepo, scope: Scope, r: DecisionRow) {
  const options = repo.decisionOptions(r.id)
  const q = r.question_id ? repo.rawQuestion(r.question_id) : null
  const answer = q ? repo.answerOf(q.id) : null
  return decisionView(r, options, q, answer, work.commentsOf(scope, 'decision', r.id))
}

export async function mapDecisionAsync(repo: Async<QuestionRepo>, work: Async<WorkRepo>, scope: Scope, r: DecisionRow) {
  const options = await repo.decisionOptions(r.id)
  const q = r.question_id ? await repo.rawQuestion(r.question_id) : null
  const answer = q ? await repo.answerOf(q.id) : null
  return decisionView(r, options, q, answer, await work.commentsOf(scope, 'decision', r.id))
}

function decisionView(r: DecisionRow, options: OptionRow[], q: QuestionRow | null, answer: ReturnType<QuestionRepo['answerOf']>, comments: ReturnType<WorkRepo['commentsOf']>) {
  const criteria = options.filter((o) => o.cons !== null).flatMap((o) => [...(o.pros ? [`Artı · ${o.label}: ${o.pros}`] : []), ...(o.cons ? [`Eksi · ${o.label}: ${o.cons}`] : [])])
  return {
    ...base(r),
    status: r.status,
    kind: 'karar' as const,
    context: r.context,
    options: options.map((o) => ({ id: o.id, label: o.label, summary: optionSummary(o) })),
    criteria,
    scores: {} as Record<string, number[]>,
    chosenOptionId: r.chosen_option_id,
    rationale: [answer?.custom, answer?.comment].filter(Boolean).join(' · '),
    consequences: '',
    supersededBy: r.superseded_by,
    sourceQuestionId: r.question_id,
    sourceQuestionKey: q?.key ?? null,
    comments: comments.map(mapComment),
    decided: r.decided_source ? { source: r.decided_source, at: r.decided_at ?? null } : null,
    originalTitle: r.original_title ?? null,
  }
}

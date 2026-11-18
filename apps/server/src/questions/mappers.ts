import type { Scope } from '../core/scope.js'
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

export const mapOption = (o: OptionRow) => ({ id: o.id, label: o.label, pros: o.pros ?? '', cons: o.cons ?? '' })

export function mapAnswer(a: AnswerRow) {
  return { optionId: a.option_id, ...(a.custom !== null ? { custom: a.custom } : {}), comment: a.comment ?? '', by: 'ceo' as const, at: a.at }
}

export function mapQuestion(repo: QuestionRepo, work: WorkRepo, scope: Scope, r: QuestionRow) {
  const answer = repo.answerOf(r.id)
  return {
    ...base(r),
    status: effectiveStatus(r),
    askedBy: r.asked_by,
    body: r.body,
    options: repo.optionsOf(r.id).map(mapOption),
    recommendedOptionId: null as string | null,
    answer: answer ? mapAnswer(answer) : null,
    comments: work.commentsOf(scope, 'question', r.id).map((c) => ({ ...mapComment(c), visibility: c.visibility })),
    roundId: null as string | null,
    decisionId: repo.decisionIdOf(r.id),
    recommendation: r.recommendation,
    source: r.source,
    withdrawnReason: r.withdrawn_reason,
    ...(answer ? { answerSeq: answer.seq } : {}),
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
    comments: work.commentsOf(scope, 'decision', r.id).map(mapComment),
  }
}

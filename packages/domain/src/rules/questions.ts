/** Soru ve karar kuralları: K-14..K-17, K-15a (spec-0001 §7.2, §20.13). */
import { deny, ok, violation, type Result } from '../result.js'
import { AGENCY_GATE_AGENT_ID } from '../token-profiles.js'
import type { Decision, Principal, Question, QuestionRuleCode } from '../types.js'

const actorOf = (p: Principal): string => (p.kind === 'ceo' ? 'ceo' : p.kind === 'agent' ? p.agentId : `system:${p.job}`)

export interface AnswerInput {
  /** null = "Hiçbiri, şöyle olsun". */
  optionId: string | null
  custom?: string
  comment?: string
}

/** spec-0040 REQ-5: kapı ajanı yalnız kendi sorusuna dokunur. */
const isOthersForGateAgent = (q: Pick<Question, 'askedBy'>, p: Principal): boolean => p.kind === 'agent' && p.agentId === AGENCY_GATE_AGENT_ID && q.askedBy !== p.agentId
const notOwnQuestion = (): Result => deny('scope_missing', 'Kapı ajanı yalnız kendi sorusunu yanıtlayabilir ve geri çekebilir.')

/**
 * K-14: soru yalnız CEO tarafından cevaplanır (oturum yeter, WebAuthn yok). Soru `open` olmalı (`question_closed`).
 * Şık sorunun şıklarından biri olmalı; `null` ise özel metin gerekir.
 */
export function canAnswer(q: Pick<Question, 'key' | 'status' | 'options'> | undefined, input: AnswerInput, p: Principal): Result {
  if (p.kind !== 'ceo') return deny('agent_not_allowed', `Ajan (${actorOf(p)}) soru cevaplayamaz.`)
  if (!q) return deny('not_found', 'Soru bulunamadı.')
  if (!isOpenish(q.status)) return violation('question_closed', `${q.key} cevaplanmış ya da kapalı.`)
  if (input.optionId !== null && !q.options.some((o) => o.id === input.optionId)) return deny('validation_failed', 'Şık bu soruya ait değil.', { fields: [{ path: 'optionId', code: 'unknown' }] })
  if (input.optionId === null && !input.custom?.trim() && q.options.length) return deny('validation_failed', '"Hiçbiri" için özel cevap metni gerekir.', { fields: [{ path: 'custom', code: 'required' }] })
  return ok()
}

/** Cevap bekleyen sorular: `open` ve netleştirme sürerken `clarification_requested` (spec-0005). */
const isOpenish = (s: Question['status']): boolean => s === 'open' || s === 'clarification_requested'

/** spec-0005 K-14a: netleştirme isteği yalnız CEO'dan; soru açık (ya da zaten netleştirmede) ve metin boş değil. */
export function canRequestClarification(q: Pick<Question, 'key' | 'status'> | undefined, text: string, p: Principal): Result {
  if (p.kind !== 'ceo') return deny('agent_not_allowed', `Ajan (${actorOf(p)}) netleştirme isteği açamaz.`)
  if (!q) return deny('not_found', 'Soru bulunamadı.')
  if (!isOpenish(q.status)) return violation('question_closed', `${q.key} cevaplanmış ya da kapalı.`)
  if (!text.trim()) return deny('validation_failed', 'Netleştirme isteği için metin gerekir.', { fields: [{ path: 'text', code: 'required' }] })
  return ok()
}

/** spec-0005 K-14b: ajan netleştirmeyi yorumla yanıtlar; yalnız `clarification_requested` soruya. Soruyu cevaplayamaz/kapatamaz. */
export function canReplyToQuestion(q: Pick<Question, 'key' | 'status' | 'askedBy'> | undefined, text: string, p: Principal): Result {
  if (p.kind !== 'agent') return deny('agent_not_allowed', 'Netleştirme yanıtı yalnız ajandan gelir (CEO yorum yazar).')
  if (!q) return deny('not_found', 'Soru bulunamadı.')
  if (isOthersForGateAgent(q, p)) return notOwnQuestion()
  if (q.status !== 'clarification_requested') return violation('wrong_stage', `${q.key} netleştirme beklemiyor.`)
  if (!text.trim()) return deny('validation_failed', 'Yanıt metni boş olamaz.', { fields: [{ path: 'text', code: 'required' }] })
  return ok()
}

/** K-15a: ajan yalnız kendi açtığı ve `open` soruyu geri çekebilir; CEO her açık soruyu. Gerekçe zorunlu. */
export function canWithdraw(q: Pick<Question, 'key' | 'status' | 'askedBy'> | undefined, reason: string, p: Principal): Result {
  if (!q) return deny('not_found', 'Soru bulunamadı.')
  if (p.kind === 'system') return deny('agent_not_allowed', 'Sistem soru geri çekemez.')
  if (isOthersForGateAgent(q, p)) return notOwnQuestion()
  if (p.kind === 'agent' && q.askedBy !== p.agentId) return deny('agent_not_allowed', `Ajan (${p.agentId}) yalnız kendi sorusunu geri çekebilir.`)
  if (!isOpenish(q.status)) return violation('question_closed', `${q.key} açık değil.`)
  if (!reason.trim()) return deny('validation_failed', 'Geri çekme gerekçesi zorunlu.', { fields: [{ path: 'reason', code: 'required' }] })
  return ok()
}

/** K-16: yalnız CEO; soru `answered` olmalı. Karar `proposed` doğar; ölçütler şık artı/eksilerinden; `answers` bağı. */
export function buildDecisionFromQuestion(
  q: Question,
  p: Principal,
  n: number,
  at: string,
): Result<{ decision: Decision }> {
  if (p.kind !== 'ceo') return deny('agent_not_allowed', `Ajan (${actorOf(p)}) karar oluşturamaz.`)
  if (q.status !== 'answered' || !q.answer) return violation('wrong_stage', `${q.key} cevaplanmadan karara dönüştürülemez.`)
  let options = q.options.map((o) => ({ id: o.id, label: o.label, summary: `Artı: ${o.pros}. Eksi: ${o.cons}.` }))
  let chosen = q.answer.optionId
  if (chosen === null) {
    options = [...options, { id: 'ozel', label: 'Özel karar', summary: q.answer.custom ?? '' }]
    chosen = 'ozel'
  }
  const criteria = q.options.flatMap((o) => [`Artı · ${o.label}: ${o.pros}`, `Eksi · ${o.label}: ${o.cons}`])
  return ok({
    decision: {
      id: `adr-${n}`,
      key: `ADR-${n}`,
      title: q.title,
      status: 'proposed',
      kind: 'karar',
      projectId: q.projectId,
      phaseId: q.phaseId,
      visibility: q.visibility,
      links: { from: [q.id], to: [] },
      createdAt: at,
      updatedAt: at,
      context: q.body,
      options,
      criteria,
      scores: {},
      chosenOptionId: chosen,
      rationale: [q.answer.custom, q.answer.comment].filter(Boolean).join(' · '),
      consequences: '',
      supersededBy: null,
      sourceQuestionId: q.id,
      comments: [],
    },
  })
}

/** K-17: kabul — karar `proposed`, seçenek kararın şıkkı (C+W). */
export function canAcceptDecision(d: Pick<Decision, 'key' | 'status' | 'options'> | undefined, optionId: string, p: Principal, assertion: boolean): Result {
  if (p.kind !== 'ceo') return deny('agent_not_allowed', `Ajan (${actorOf(p)}) karar kabul edemez.`)
  if (!assertion) return deny('webauthn_required', 'Karar kabulü için passkey doğrulaması gerekir.')
  if (!d) return deny('not_found', 'Karar bulunamadı.')
  if (d.status !== 'proposed') return violation('wrong_stage', `${d.key} önerilmiş durumda değil.`)
  if (!d.options.some((o) => o.id === optionId)) return deny('validation_failed', 'Seçenek bu kararın şıkkı değil.', { fields: [{ path: 'optionId', code: 'unknown' }] })
  return ok()
}

/** K-17: yerini alma — eski karar `accepted` olmalı; başlık ve gerekçe zorunlu (C+W). */
export function canSupersede(d: Pick<Decision, 'key' | 'status'> | undefined, input: { title: string; reason: string }, p: Principal, assertion: boolean): Result {
  if (p.kind !== 'ceo') return deny('agent_not_allowed', `Ajan (${actorOf(p)}) kararın yerini alamaz.`)
  if (!assertion) return deny('webauthn_required', 'Yerini alma için passkey doğrulaması gerekir.')
  if (!d) return deny('not_found', 'Karar bulunamadı.')
  if (d.status !== 'accepted') return violation('wrong_stage', `${d.key} kabul edilmiş değil; yalnız kabul edilmiş karar yerini bırakır.`)
  if (!input.title.trim()) return deny('validation_failed', 'Başlık boş olamaz.', { fields: [{ path: 'title', code: 'required' }] })
  return ok()
}

/** spec-0042 §3: kural kodları; `warnings[]` ve alt kod bu sırayı izler. */
export const QUESTION_RULE_CODES: readonly QuestionRuleCode[] = ['recommendation_missing', 'source_missing', 'rollback_missing', 'options_missing', 'question_multiple', 'question_too_long']

export interface QuestionRuleInput {
  title: string
  body?: string | null | undefined
  recommendation?: string | null | undefined
  source?: string | null | undefined
  rollbackCost?: string | null | undefined
  /** `recommendsSomething(recommended)` (ekranda: önerilen değer ya da şık var). */
  hasRecommended: boolean
  /** `kind` açıkça `single` gönderildi (ekran her zaman `false` verir). */
  explicitSingle: boolean
  optionCount: number
}

/** Önerilen değer öneri sayılır mı: şık listesiyse (girdide `options`, saklananda `optionIds`) en az bir şık ister. */
export function recommendsSomething(v: object | null | undefined): boolean {
  if (!v) return false
  const list = 'options' in v ? v.options : 'optionIds' in v ? v.optionIds : undefined
  return !Array.isArray(list) || list.length > 0
}

const blank = (v: string | null | undefined): boolean => !v?.trim()

/** İhlal edilen kurallar, sabit sırada. Biçimi denetler, içeriği değil. */
export function questionRuleViolations(q: QuestionRuleInput): QuestionRuleCode[] {
  const broken: Record<QuestionRuleCode, boolean> = {
    recommendation_missing: blank(q.recommendation) && !q.hasRecommended,
    source_missing: blank(q.source),
    rollback_missing: blank(q.rollbackCost),
    options_missing: q.explicitSingle && q.optionCount < 2,
    question_multiple: q.title.split('?').length > 2,
    question_too_long: (q.body ?? '').split(/\r?\n/).filter((l) => !blank(l)).length > 8,
  }
  return QUESTION_RULE_CODES.filter((c) => broken[c])
}

/** spec-0042 §4: ajan sorusu (`askedBy`: CEO `ceo`, sistem ve içe aktarma `system:<iş>`, ajan kendi kimliği). */
export const isAgentQuestion = (askedBy: string): boolean => askedBy !== 'ceo' && !askedBy.startsWith('system:')

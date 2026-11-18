/**
 * WP-12 (F-61..F-63, F-99): zengin soru türleri, tipli cevap, öneri ("Tab hayaleti") ve "cevabınla değiştirdim" kaydı.
 * Eklemelidir: `single` (tek seçim) eski `AnswerInput` yolunu kullanır; diğer türler tipli cevapla gelir.
 */
import { deny, ok, violation, type Result } from './result.js'
import type { Principal } from './types.js'

export const QUESTION_KINDS = ['single', 'multi', 'yesno', 'ranking', 'number', 'date', 'text'] as const
export type QuestionKind = (typeof QUESTION_KINDS)[number]

/** Türe özgü sınırlar: çoklu seçimde şık sayısı, sayıda değer, tarihte gün (`YYYY-MM-DD`) aralığı, metinde uzunluk. */
export interface QuestionTypeSpec {
  min?: number
  max?: number
  unit?: string
  step?: number
  minDate?: string
  maxDate?: string
}

/** "Diyagramda göster": şık bir diyagramın düğümlerine bağlanır; tıklayınca tuval o düğümlere odaklı açılır. */
export interface OptionDiagramRef {
  diagramId: string
  nodeIds: string[]
}

/** Tipli cevap. `single` yalnız öneri değeri olarak bulunur (cevap `/answer` yolundadır). */
export type TypedValue =
  | { kind: 'multi'; optionIds: string[] }
  | { kind: 'yesno'; value: boolean }
  | { kind: 'ranking'; optionIds: string[] }
  | { kind: 'number'; value: number }
  | { kind: 'date'; value: string }
  | { kind: 'text'; value: string }
export type RecommendedValue = TypedValue | { kind: 'single'; optionId: string }
/** Yarım tur taslağı: tipli değer ya da tek seçimde seçilen şık (`none` = "Hiçbiri", metin `custom`da). */
export type DraftValue = TypedValue | { kind: 'single'; optionId: string; custom?: string | undefined }

export interface ChangeEntry {
  /** Etkilenen kayıt türü (serbest etiket: issue, document, diagram, spec, decision, requirement...). */
  type: string
  /** Kayıt anahtarı (örn. `SR-I12`) ya da kimliği. */
  ref: string
  summary: string
  before?: string | undefined
  after?: string | undefined
}

/** "Cevabınla şunu değiştirdim": ajanın, CEO cevabından doğan değişiklik özeti ve bağlı kayıtların fark özeti. */
export interface ChangeReport {
  id: string
  by: string
  at: string
  summary: string
  changes: ChangeEntry[]
}

export const KIND_LABEL: Record<QuestionKind, string> = {
  single: 'Tek seçim',
  multi: 'Çoklu seçim',
  yesno: 'Evet / hayır',
  ranking: 'Sıralama',
  number: 'Sayı',
  date: 'Tarih',
  text: 'Serbest metin',
}

/** Şıklı türler (ajan şık vermek zorunda). */
export const isChoiceKind = (k: QuestionKind): boolean => k === 'single' || k === 'multi' || k === 'ranking'

const DATE = /^\d{4}-\d{2}-\d{2}$/
export const isIsoDay = (s: string): boolean => {
  if (!DATE.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

const bad = (path: string, code: string, reason: string): Result => deny('validation_failed', reason, { fields: [{ path, code }] })

/** Soru açılırken tür/şık/sınır tutarlılığı. */
export function validateQuestionDef(kind: QuestionKind, optionCount: number, spec: QuestionTypeSpec | undefined): Result {
  if ((kind === 'multi' || kind === 'ranking') && optionCount < 2) return bad('options', 'min_2', `${KIND_LABEL[kind]} için en az iki şık gerekir.`)
  if ((kind === 'yesno' || kind === 'number' || kind === 'date' || kind === 'text') && optionCount > 0) return bad('options', 'not_allowed', `${KIND_LABEL[kind]} sorusunda şık olmaz.`)
  const s = spec ?? {}
  if (s.min !== undefined && s.max !== undefined && s.min > s.max) return bad('spec', 'min_gt_max', 'min, max değerinden büyük olamaz.')
  if (kind === 'multi') {
    if (s.min !== undefined && (!Number.isInteger(s.min) || s.min < 0)) return bad('spec.min', 'invalid', 'min tam sayı olmalı.')
    if (s.max !== undefined && (!Number.isInteger(s.max) || s.max < 1 || s.max > optionCount)) return bad('spec.max', 'invalid', 'max şık sayısını aşamaz.')
    if (s.min !== undefined && s.min > optionCount) return bad('spec.min', 'invalid', 'min şık sayısını aşamaz.')
  }
  if (kind === 'date') {
    for (const [k, v] of [['minDate', s.minDate], ['maxDate', s.maxDate]] as const) if (v !== undefined && !isIsoDay(v)) return bad(`spec.${k}`, 'invalid', 'Tarih YYYY-AA-GG olmalı.')
    if (s.minDate && s.maxDate && s.minDate > s.maxDate) return bad('spec', 'min_gt_max', 'minDate, maxDate değerinden büyük olamaz.')
  }
  return ok()
}

type Opt = { id: string }

/** Tipli değerin tür/şık/sınır doğrulaması (CEO cevabı ve ajan önerisi). `value.kind` sorunun türüne eşit olmalı. */
export function validateTypedValue(kind: QuestionKind, spec: QuestionTypeSpec | undefined, options: Opt[], value: TypedValue): Result {
  if (value.kind !== kind) return bad('value.kind', 'mismatch', `Bu soru ${KIND_LABEL[kind]} türünde.`)
  const s = spec ?? {}
  const ids = new Set(options.map((o) => o.id))
  switch (value.kind) {
    case 'multi': {
      const v = value.optionIds
      if (new Set(v).size !== v.length) return bad('value.optionIds', 'duplicate', 'Aynı şık iki kez seçilemez.')
      if (v.some((x) => !ids.has(x))) return bad('value.optionIds', 'unknown', 'Şık bu soruya ait değil.')
      if (v.length < (s.min ?? 1)) return bad('value.optionIds', 'too_few', `En az ${s.min ?? 1} şık seçin.`)
      if (s.max !== undefined && v.length > s.max) return bad('value.optionIds', 'too_many', `En fazla ${s.max} şık seçin.`)
      return ok()
    }
    case 'ranking': {
      const v = value.optionIds
      if (v.length !== options.length || new Set(v).size !== v.length || v.some((x) => !ids.has(x))) return bad('value.optionIds', 'incomplete', 'Sıralama tüm şıkları bir kez içermeli.')
      return ok()
    }
    case 'yesno':
      return typeof value.value === 'boolean' ? ok() : bad('value.value', 'invalid', 'Evet ya da hayır seçin.')
    case 'number': {
      const n = value.value
      if (!Number.isFinite(n)) return bad('value.value', 'invalid', 'Geçerli bir sayı girin.')
      if (s.min !== undefined && n < s.min) return bad('value.value', 'too_small', `En az ${s.min}${s.unit ? ` ${s.unit}` : ''} olmalı.`)
      if (s.max !== undefined && n > s.max) return bad('value.value', 'too_large', `En fazla ${s.max}${s.unit ? ` ${s.unit}` : ''} olmalı.`)
      if (s.step !== undefined && s.step > 0) {
        const k = (n - (s.min ?? 0)) / s.step
        if (Math.abs(k - Math.round(k)) > 1e-9) return bad('value.value', 'step', `Değer ${s.step} adımlarıyla olmalı.`)
      }
      return ok()
    }
    case 'date': {
      if (!isIsoDay(value.value)) return bad('value.value', 'invalid', 'Tarih YYYY-AA-GG olmalı.')
      if (s.minDate && value.value < s.minDate) return bad('value.value', 'too_early', `Tarih ${s.minDate} ya da sonrası olmalı.`)
      if (s.maxDate && value.value > s.maxDate) return bad('value.value', 'too_late', `Tarih ${s.maxDate} ya da öncesi olmalı.`)
      return ok()
    }
    case 'text': {
      const t = value.value.trim()
      if (!t) return bad('value.value', 'required', 'Metin boş olamaz.')
      if (s.max !== undefined && t.length > s.max) return bad('value.value', 'too_long', `En fazla ${s.max} karakter.`)
      return ok()
    }
  }
}

/** Tipli cevabın insan okur özeti (soru listesi, karar gerekçesi ve eski okuyucular için `custom` sütununa da yazılır). */
export function summarizeTyped(value: TypedValue, options: Array<{ id: string; label: string }>, spec?: QuestionTypeSpec): string {
  const label = (id: string) => options.find((o) => o.id === id)?.label ?? id
  switch (value.kind) {
    case 'multi':
      return value.optionIds.map(label).join(', ')
    case 'ranking':
      return value.optionIds.map((id, i) => `${i + 1}. ${label(id)}`).join(' > ')
    case 'yesno':
      return value.value ? 'Evet' : 'Hayır'
    case 'number':
      return `${value.value}${spec?.unit ? ` ${spec.unit}` : ''}`
    case 'date':
      return value.value
    case 'text':
      return value.value.trim()
  }
}

type QStatus = 'open' | 'clarification_requested' | 'answered' | 'decided' | 'withdrawn' | 'converted'
const isOpenish = (s: QStatus): boolean => s === 'open' || s === 'clarification_requested'
const actorOf = (p: Principal): string => (p.kind === 'ceo' ? 'ceo' : p.kind === 'agent' ? p.agentId : `system:${p.job}`)

interface TypedQ {
  key: string
  status: QStatus
  kind?: QuestionKind | undefined
  typeSpec?: QuestionTypeSpec | undefined
  options: Opt[]
}

/** Tipli cevap: yalnız CEO, soru açık, tür `single` değil, değer sınırlara uyar. */
export function canAnswerTyped(q: TypedQ | undefined, value: TypedValue, p: Principal): Result {
  if (p.kind !== 'ceo') return deny('agent_not_allowed', `Ajan (${actorOf(p)}) soru cevaplayamaz.`)
  if (!q) return deny('not_found', 'Soru bulunamadı.')
  if (!isOpenish(q.status)) return violation('question_closed', `${q.key} cevaplanmış ya da kapalı.`)
  const kind = q.kind ?? 'single'
  if (kind === 'single') return deny('validation_failed', 'Tek seçimli soru /answer ile cevaplanır.', { fields: [{ path: 'value.kind', code: 'mismatch' }] })
  return validateTypedValue(kind, q.typeSpec, q.options, value)
}

/** Taslak: yalnız CEO, soru açık. Değer eksik olabilir (yarım tur); doluysa biçimi türe uymalı (sınırlar gönderimde denetlenir). */
export function canSaveDraft(q: TypedQ | undefined, value: DraftValue | null, p: Principal): Result {
  if (p.kind !== 'ceo') return deny('agent_not_allowed', `Ajan (${actorOf(p)}) taslak kaydedemez.`)
  if (!q) return deny('not_found', 'Soru bulunamadı.')
  if (!isOpenish(q.status)) return violation('question_closed', `${q.key} cevaplanmış ya da kapalı.`)
  if (value === null) return ok()
  const kind = q.kind ?? 'single'
  if (value.kind !== kind) return bad('value.kind', 'mismatch', `Bu soru ${KIND_LABEL[kind]} türünde.`)
  if (value.kind === 'single') return value.optionId === 'none' || q.options.some((o) => o.id === value.optionId) ? ok() : bad('value.optionId', 'unknown', 'Şık bu soruya ait değil.')
  if (value.kind === 'multi' || value.kind === 'ranking') {
    const ids = new Set(q.options.map((o) => o.id))
    if (value.optionIds.some((x) => !ids.has(x)) || new Set(value.optionIds).size !== value.optionIds.length) return bad('value.optionIds', 'unknown', 'Şık bu soruya ait değil.')
    return ok()
  }
  if (value.kind === 'date' && value.value !== '' && !isIsoDay(value.value)) return bad('value.value', 'invalid', 'Tarih YYYY-AA-GG olmalı.')
  if (value.kind === 'number' && !Number.isFinite(value.value)) return bad('value.value', 'invalid', 'Geçerli bir sayı girin.')
  return ok()
}

/** "Cevabınla değiştirdim": yalnız ajan, soru cevaplanmış (ya da karara dönmüş) olmalı, özet boş olamaz. */
export function canReportChange(q: { key: string; status: QStatus } | undefined, summary: string, p: Principal): Result {
  if (p.kind !== 'agent') return deny('agent_not_allowed', 'Değişiklik özetini yalnız ajan yazar.')
  if (!q) return deny('not_found', 'Soru bulunamadı.')
  if (q.status !== 'answered' && q.status !== 'decided' && q.status !== 'converted') return violation('wrong_stage', `${q.key} henüz cevaplanmadı.`)
  if (!summary.trim()) return deny('validation_failed', 'Özet boş olamaz.', { fields: [{ path: 'summary', code: 'required' }] })
  return ok()
}

/**
 * Hayalet öneri (Tab): şıklı türlerde önerilen şık(lar), sıralamada önerilen sıra, evet/hayır, sayı, tarih.
 * `text` türünde öneri yoktur. Metin: ajanın gerekçesi, yoksa değerin özeti.
 */
export function typedGhost(q: {
  kind?: QuestionKind | undefined
  typeSpec?: QuestionTypeSpec | undefined
  options: Array<{ id: string; label: string }>
  recommendedValue?: RecommendedValue | null | undefined
  recommendation?: string | null | undefined
}): { value: TypedValue; text: string } | null {
  const r = q.recommendedValue
  const kind = q.kind ?? 'single'
  if (!r || r.kind === 'single' || r.kind === 'text' || r.kind !== kind) return null
  const rationale = (q.recommendation ?? '').trim()
  return { value: r, text: rationale || summarizeTyped(r, q.options, q.typeSpec) }
}

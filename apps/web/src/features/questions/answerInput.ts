import { typedGhost, validateTypedValue, type DraftValue, type Question, type QuestionKind, type TypedValue } from '@tabtab/domain'
import { ghostOf } from './recommend'

// WP-12: tek soru için cevap girişi durumu (tüm türler). Detay sayfası ve soru turu sayfası aynı mantığı kullanır.

export const NONE = 'none'

export interface InputState {
  /** Tek seçim: seçilen şık kimliği, `none` ("Hiçbiri") ya da boş. */
  choice: string
  /** `none` seçiliyken yazılan metin. */
  custom: string
  /** Diğer türler: tipli değer (henüz girilmediyse null). */
  typed: TypedValue | null
  comment: string
}

export const kindOf = (q: Pick<Question, 'kind'>): QuestionKind => q.kind ?? 'single'
export const isTyped = (q: Pick<Question, 'kind'>): boolean => kindOf(q) !== 'single'

/** Taslak varsa ondan, yoksa boş (tek seçimde önerilen şık hayalet olarak gelir, otomatik seçilmez). */
export function initialState(q: Question): InputState {
  const d = q.draft
  const empty: InputState = { choice: '', custom: '', typed: null, comment: d?.comment ?? '' }
  if (!d?.value) return empty
  if (d.value.kind === 'single') return { ...empty, choice: d.value.optionId, custom: d.value.custom ?? '' }
  return { ...empty, typed: d.value }
}

/** Sunucuya kaydedilecek taslak: hiçbir şey girilmediyse boş değer. */
export function toDraft(q: Question, s: InputState): { value: DraftValue | null; comment: string } {
  if (isTyped(q)) return { value: s.typed, comment: s.comment }
  return { value: s.choice ? { kind: 'single', optionId: s.choice, ...(s.choice === NONE && s.custom ? { custom: s.custom } : {}) } : null, comment: s.comment }
}

export const hasInput = (q: Question, s: InputState): boolean => {
  const d = toDraft(q, s)
  return d.value !== null || d.comment.trim() !== ''
}

/** Boş dize = gönderilebilir. Sınırlar domain'deki sunucu kuralıyla aynıdır. */
export function stateError(q: Question, s: InputState): string {
  if (!isTyped(q)) {
    if (!s.choice) return 'Bir şık seçin.'
    if (s.choice === NONE && !s.custom.trim()) return 'Nasıl olmasını istediğinizi yazın.'
    return ''
  }
  if (!s.typed) return kindOf(q) === 'ranking' ? 'Sırayı belirleyin: bir öğeyi taşıyın ya da "Bu sırayı onayla".' : 'Bir cevap girin.'
  const r = validateTypedValue(kindOf(q), q.typeSpec, q.options, s.typed)
  return r.ok ? '' : r.reason
}

export const isReady = (q: Question, s: InputState): boolean => stateError(q, s) === ''

/** Tab hayaleti: önerilen şık/şıklar, sıra, evet/hayır, sayı, tarih. Metin türünde öneri yoktur. */
export function ghostFor(q: Question): { patch: Partial<InputState>; text: string } | null {
  if (!isTyped(q)) {
    const g = ghostOf(q)
    return g ? { patch: { choice: g.optionId }, text: g.text } : null
  }
  const g = typedGhost(q)
  return g ? { patch: { typed: g.value }, text: g.text } : null
}

/** Önerilen değer (Tab ile hızlı cevap): tipli türler için değer, tek seçim için şık. */
export function recommendedAnswer(q: Question): { typed: TypedValue } | { optionId: string } | null {
  if (!isTyped(q)) {
    const g = ghostOf(q)
    return g ? { optionId: g.optionId } : null
  }
  const g = typedGhost(q)
  return g ? { typed: g.value } : null
}

/** Tuvali ilgili düğümlere odaklı açar (`/mimari?d=<diyagram>&n=<düğümler>`). */
export const diagramLink = (d: { diagramId: string; nodeIds: string[] }): string => `/mimari?d=${encodeURIComponent(d.diagramId)}${d.nodeIds.length ? `&n=${d.nodeIds.map(encodeURIComponent).join(',')}` : ''}`

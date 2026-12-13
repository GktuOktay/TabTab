import { typedGhost, validateTypedValue, type DraftValue, type Question, type QuestionKind, type TypedValue } from '@tabtab/domain'
import { ghostOf } from './recommend'
import { bodyChoiceByLabel, bodyChoiceId, bodyChoicesOf, NONE, outgoing, type Outgoing } from './bodyChoices'

// WP-12: tek soru için cevap girişi durumu (tüm türler). Detay sayfası ve soru turu sayfası aynı mantığı kullanır.

export { NONE }

export interface InputState {
  /** Tek seçim: seçilen şık kimliği, `none` ("Hiçbiri") ya da boş. */
  choice: string
  /** Diğer türler: tipli değer (henüz girilmediyse null). */
  typed: TypedValue | null
  /** "Kendi cevabım" metni: şıksızken cevabın kendisi, şıkla birlikte yorum. */
  comment: string
}

export const kindOf = (q: Pick<Question, 'kind'>): QuestionKind => q.kind ?? 'single'
export const isTyped = (q: Pick<Question, 'kind'>): boolean => kindOf(q) !== 'single'

/** Taslak varsa ondan, yoksa boş (tek seçimde önerilen şık hayalet olarak gelir, otomatik seçilmez). */
export function initialState(q: Question): InputState {
  const d = q.draft
  const empty: InputState = { choice: '', typed: null, comment: d?.comment ?? '' }
  if (!d?.value) return empty
  if (d.value.kind !== 'single') return { ...empty, typed: d.value }
  const v = d.value
  if (v.optionId !== NONE) return { ...empty, choice: v.optionId }
  const label = bodyChoiceByLabel(q, v.custom ?? '')
  if (label) return { ...empty, choice: label }
  // etiketle eşleşmeyen "Hiçbiri" taslağı: metin "Kendi cevabım" alanına döner
  return { ...empty, choice: NONE, comment: [v.custom ?? '', d.comment ?? ''].filter(Boolean).join('\n\n') }
}

/** Sunucuya kaydedilecek taslak: hiçbir şey girilmediyse boş değer. Gövde şıkkı `none` + etiket olarak saklanır (sunucu taslak kuralı değişmez). */
export function toDraft(q: Question, s: InputState): { value: DraftValue | null; comment: string } {
  if (isTyped(q)) return { value: s.typed, comment: s.comment }
  if (!s.choice) return { value: null, comment: s.comment }
  if (s.choice === NONE) return { value: { kind: 'single', optionId: NONE, ...(s.comment ? { custom: s.comment } : {}) }, comment: '' }
  const i = Number(s.choice.startsWith('body:') ? s.choice.slice(5) : NaN)
  const label = Number.isInteger(i) ? bodyChoicesOf(q)[i]?.label : undefined
  if (s.choice === bodyChoiceId(i) && label !== undefined) return { value: { kind: 'single', optionId: NONE, custom: label }, comment: s.comment }
  return { value: { kind: 'single', optionId: s.choice }, comment: s.comment }
}

export const hasInput = (q: Question, s: InputState): boolean => {
  const d = toDraft(q, s)
  return d.value !== null || d.comment.trim() !== ''
}

/** Gönderilecek cevap (ya da hata): tek kaynak, bkz. `outgoing`. */
export const outgoingOf = (q: Question, s: InputState): Outgoing =>
  outgoing(q, s, (v) => {
    const r = validateTypedValue(kindOf(q), q.typeSpec, q.options, v)
    return r.ok ? '' : r.reason
  })

/** Boş dize = gönderilebilir. Sınırlar domain'deki sunucu kuralıyla aynıdır. */
export function stateError(q: Question, s: InputState): string {
  const o = outgoingOf(q, s)
  return 'error' in o ? o.error : ''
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

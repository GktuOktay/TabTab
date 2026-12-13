import { bodyOptions, type BodyOption, type Question, type TypedValue } from '@tabtab/domain'

// spec-0019 CB-2/CB-3: soru gövdesinden okunan şıklar ve "Kendi cevabım" kuralları. Detay formu, soru turu ve tipli form aynı yardımcıyı kullanır.

export const NONE = 'none'
export const MAX_OWN = 5000
const BODY_PREFIX = 'body:'

export const MSG_SINGLE_EMPTY = 'Bir şık seçin, kendi cevabınızı yazın ya da netleştirme isteyin.'
export const MSG_TYPED_EMPTY = 'Bir cevap girin ya da "Kendi cevabım" alanına yazın.'
export const MSG_NONE_EMPTY = 'Nasıl olmasını istediğinizi yazın.'
export const HELP_WITH_CHOICE = 'Seçtiğiniz cevapla birlikte yorum olarak gider.'
export const HELP_AS_ANSWER = 'Yazdığınız metin cevabınız olarak gider.'

const cache = new Map<string, BodyOption[]>()

/** Yapısal şık yoksa tek seçimli sorunun gövdesinden okunan şıklar; yoksa boş. Yapısal şık her zaman kazanır. */
export function bodyChoicesOf(q: Pick<Question, 'kind' | 'options' | 'body'>): BodyOption[] {
  if ((q.kind ?? 'single') !== 'single' || q.options.length > 0) return []
  const hit = cache.get(q.body)
  if (hit) return hit
  const r = bodyOptions(q.body)
  if (cache.size > 50) cache.clear()
  cache.set(q.body, r)
  return r
}

export const bodyChoiceId = (i: number): string => `${BODY_PREFIX}${i}`
export const isBodyChoiceId = (id: string): boolean => id.startsWith(BODY_PREFIX)
const bodyIndex = (id: string): number => (isBodyChoiceId(id) ? Number(id.slice(BODY_PREFIX.length)) : -1)

/** Etikete göre yeniden eşleşen şık kimliği (taslak dönüşü); eşleşme yoksa null. */
export function bodyChoiceByLabel(q: Pick<Question, 'kind' | 'options' | 'body'>, label: string): string | null {
  const i = bodyChoicesOf(q).findIndex((o) => o.label === label)
  return i >= 0 ? bodyChoiceId(i) : null
}

/** Şık/değer seçili mi? ("Hiçbiri" bir seçim değildir: ondan sonra metin cevabın kendisidir.) */
export const hasSelection = (isTypedQ: boolean, choice: string, typed: TypedValue | null): boolean => (isTypedQ ? typed !== null : choice !== '' && choice !== NONE)

export type Outgoing =
  | { error: string }
  | { kind: 'answer'; input: { optionId: string | null; custom?: string; comment: string } }
  | { kind: 'typed'; input: { value: TypedValue; comment?: string } }

/**
 * Gönderilecek cevap. Şıksız metin = `custom`; şıkla birlikte metin = yorum; "Hiçbiri"den sonra metin cevabın kendisidir ve şık gitmez.
 * Gövde şıkkı `{optionId:null, custom:<etiket>}` gider. Tipli türde değer yoksa metin `custom` olarak /answer'a gider.
 */
export function outgoing(q: Pick<Question, 'kind' | 'options' | 'body'>, s: { choice: string; typed: TypedValue | null; comment: string }, validTyped: (v: TypedValue) => string): Outgoing {
  const text = s.comment.trim()
  if ((q.kind ?? 'single') !== 'single') {
    if (s.typed) {
      const e = validTyped(s.typed)
      return e ? { error: e } : { kind: 'typed', input: { value: s.typed, ...(text ? { comment: text } : {}) } }
    }
    return text ? { kind: 'answer', input: { optionId: null, custom: text, comment: '' } } : { error: MSG_TYPED_EMPTY }
  }
  if (s.choice === NONE) return text ? { kind: 'answer', input: { optionId: null, custom: text, comment: '' } } : { error: MSG_NONE_EMPTY }
  if (s.choice === '') return text ? { kind: 'answer', input: { optionId: null, custom: text, comment: '' } } : { error: MSG_SINGLE_EMPTY }
  if (isBodyChoiceId(s.choice)) {
    const o = bodyChoicesOf(q)[bodyIndex(s.choice)]
    return o ? { kind: 'answer', input: { optionId: null, custom: o.label, comment: text } } : { error: MSG_SINGLE_EMPTY }
  }
  return { kind: 'answer', input: { optionId: s.choice, comment: text } }
}

/** Bant: `custom` ana değerse (şıksız ya da tipli soruda şıksız cevap) altta ayrıca yazılmaz. */
export const customIsMain = (q: Pick<Question, 'kind' | 'options' | 'answer'>): boolean => {
  const a = q.answer
  return !!a && !a.value && a.optionId == null && !!a.custom && (q.options.length === 0 || (q.kind ?? 'single') !== 'single')
}

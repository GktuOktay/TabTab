import type { Question } from '@tabtab/domain'

type Rec = Pick<Question, 'options' | 'recommendedOptionId' | 'recommendation'>

const norm = (s: string) => s.trim().toLowerCase()

/**
 * Ajanın önerdiği şık. Sunucu `recommendedOptionId` doldurmaz (yalnız serbest metin `recommendation` gelir):
 * kimlik yoksa öneri metni bir şıkkın etiketiyle eşleşir ya da onunla başlarsa o şık sayılır.
 */
export function recommendedOptionOf(q: Rec): { id: string; label: string; pros: string } | null {
  const byId = q.options.find((o) => o.id === q.recommendedOptionId)
  if (byId) return byId
  const r = norm(q.recommendation ?? '')
  if (!r) return null
  const hits = q.options.filter((o) => {
    const l = norm(o.label)
    return l !== '' && (r === l || r.startsWith(`${l} `) || r.startsWith(`${l},`) || r.startsWith(`${l}:`) || r.startsWith(`${l}.`) || r.startsWith(`${l} -`))
  })
  return hits.length === 1 ? hits[0]! : null
}

/** Hayalet öneri: önerilen şık ve gerekçesi (ajanın metni etiketten fazlaysa o; yoksa şıkkın artısı). */
export function ghostOf(q: Rec): { optionId: string; text: string } | null {
  const o = recommendedOptionOf(q)
  if (!o) return null
  const rec = (q.recommendation ?? '').trim()
  const text = rec && norm(rec) !== norm(o.label) ? rec : o.pros
  return text ? { optionId: o.id, text } : null
}

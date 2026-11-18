import type { Section } from './parse'

export interface SearchHit {
  slug: string
  guide: string
  heading: string
  id: string
  snippet: string
}

interface Searchable {
  slug: string
  title: string
  sections: Section[]
}

const lower = (s: string) => s.toLocaleLowerCase('tr')

/** Yardım içinde arama: her sözcük bölüm başlığında ya da metninde geçmeli (Türkçe büyük/küçük harf duyarsız). */
export function searchGuides(guides: Searchable[], query: string, limit = 30): SearchHit[] {
  const terms = lower(query).split(/\s+/).filter(Boolean)
  if (terms.length === 0) return []
  const hits: SearchHit[] = []
  for (const g of guides) {
    for (const s of g.sections) {
      const text = lower(`${s.heading} ${s.text}`)
      if (!terms.every((t) => text.includes(t))) continue
      const body = s.text.trim()
      const at = Math.max(0, lower(body).indexOf(terms[0]))
      const from = Math.max(0, at - 40)
      const snippet = body ? `${from > 0 ? '…' : ''}${body.slice(from, from + 140)}${from + 140 < body.length ? '…' : ''}` : ''
      hits.push({ slug: g.slug, guide: g.title, heading: s.heading, id: s.id, snippet })
      if (hits.length >= limit) return hits
    }
  }
  return hits
}

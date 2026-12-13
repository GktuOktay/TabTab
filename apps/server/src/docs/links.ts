// WP-5: markdown gövdesindeki `[[hedef]]` ve `[[hedef|etiket]]` bağlarını çıkarır. Kod çitleri ve satır içi kod atlanır.

const FENCE = /^(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n\1[`~]*[ \t]*(?=\n|$)|$)/gm
const INLINE_CODE = /`[^`\n]*`/g
const LINK = /\[\[([^[\]\n|]{1,120})(?:\|([^[\]\n]{0,120}))?\]\]/g

/** Karşılaştırma biçimi: Unicode NFC, küçük harf (tr), boşluklar tek aralık. */
export const normLink = (s: string): string => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr')

export interface WikiLink {
  target: string
  label: string
}

export function extractWikiLinks(md: string): WikiLink[] {
  const text = md.replace(FENCE, ' ').replace(INLINE_CODE, ' ')
  const seen = new Map<string, WikiLink>()
  for (const m of text.matchAll(LINK)) {
    const raw = m[1]!.trim()
    const target = normLink(raw)
    if (target && !seen.has(target)) seen.set(target, { target, label: (m[2] ?? raw).trim() || raw })
  }
  return [...seen.values()].slice(0, 200)
}

/**
 * `GET /documents/:id/links` için: `extractWikiLinks` ile aynı hedefler, aynı sıra ve sınır, ama ham (küçük harfe çevrilmemiş) metinle.
 * Türkçe küçük harf I/ı kayıplıdır; anahtar eşlemesi ham metin üzerinden yapılır. `document_link`'e yazılanı değiştirmez.
 */
export function extractWikiLinkRefs(md: string): Array<{ target: string; raw: string }> {
  const text = md.replace(FENCE, ' ').replace(INLINE_CODE, ' ')
  const seen = new Map<string, { target: string; raw: string }>()
  for (const m of text.matchAll(LINK)) {
    const raw = m[1]!.normalize('NFC').trim().replace(/\s+/g, ' ')
    const target = normLink(raw)
    if (target && !seen.has(target)) seen.set(target, { target, raw })
  }
  return [...seen.values()].slice(0, 200)
}

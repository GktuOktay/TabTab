// WP-5: `[[bağ]]` sözdizimi (sunucudaki `docs/links.ts` ile aynı normalleştirme). Hedefler: belge, iş, spec.

export type WikiKind = 'doc' | 'issue' | 'spec'
export interface WikiTarget {
  kind: WikiKind
  id: string
  key: string
  title: string
  /** Sunucunun çözdüğü hedef (normLink(ham)); varsa çözüm yalnız buna bakar. */
  target?: string
}

export const normLink = (s: string): string => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr')

export function wikiPath(t: WikiTarget): string {
  return t.kind === 'doc' ? `/belgeler/${t.id}` : t.kind === 'issue' ? `/isler/${t.id}` : `/specler/${t.id}`
}

export const KIND_NAME: Record<WikiKind, string> = { doc: 'Belge', issue: 'İş', spec: 'Spec' }

/** Anahtar başlıktan önce eşleşir (anahtar tektir; başlıklar çakışabilir, ilk gelen kazanır). */
export function buildResolver(targets: readonly WikiTarget[]): (text: string) => WikiTarget | undefined {
  const byKey = new Map<string, WikiTarget>()
  const byTitle = new Map<string, WikiTarget>()
  const byTarget = new Map<string, WikiTarget>()
  for (const t of targets) {
    if (t.target !== undefined) {
      if (!byTarget.has(t.target)) byTarget.set(t.target, t)
      continue
    }
    if (t.key) byKey.set(normLink(t.key), t)
    const n = normLink(t.title)
    if (n && !byTitle.has(n)) byTitle.set(n, t)
  }
  return (text) => byTarget.get(normLink(text)) ?? byKey.get(normLink(text)) ?? byTitle.get(normLink(text))
}

export function filterTargets(targets: readonly WikiTarget[], query: string, limit = 8): WikiTarget[] {
  const q = normLink(query)
  const hit = targets.filter((t) => !q || normLink(t.key).includes(q) || normLink(t.title).includes(q))
  return hit.slice(0, limit)
}

const SKIP = /(^|\n)(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n\2[`~]*[ \t]*(?=\n|$)|$)|`[^`\n]*`/g
const LINK = /\[\[([^[\]\n|]{1,120})(?:\|([^[\]\n]{0,120}))?\]\]/g
const escLabel = (s: string) => s.replace(/[\\[\]()*_`<>]/g, '\\$&')

/**
 * `[[hedef|etiket]]` → çözümlenirse markdown bağı (`[etiket](/belgeler/…)`), çözülemezse kaçışlı düz metin.
 * Kod çitleri ve satır içi kod olduğu gibi kalır.
 */
export function wikiToMarkdown(md: string, resolve: (t: string) => WikiTarget | undefined): string {
  const repl = (seg: string) =>
    seg.replace(LINK, (_m, target: string, label?: string) => {
      const t = resolve(target)
      const text = (label ?? target).trim() || target.trim()
      return t ? `[${escLabel(text)}](${wikiPath(t)})` : `\\[\\[${escLabel(text)}\\]\\]`
    })
  let out = ''
  let last = 0
  for (const m of md.matchAll(SKIP)) {
    out += repl(md.slice(last, m.index)) + m[0]
    last = m.index + m[0].length
  }
  return out + repl(md.slice(last))
}

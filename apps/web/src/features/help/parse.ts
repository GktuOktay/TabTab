/**
 * Yardım sayfaları için küçük markdown ayrıştırıcı (ağaç üretir; çizim markdown.tsx'te). HTML dizesi üretmez: markdown önce bir ağaca (Block) ayrılır, sonra
 * React öğelerine çevrilir (React metni kaçırır). `dangerouslySetInnerHTML`/`innerHTML` yok; CSP ve Trusted Types ile uyumludur.
 * Desteklenen: başlık (`{#kimlik}` ekiyle), paragraf, `-`/`1.` listeler, tablo, kod bloğu, alıntı, ayraç;
 * satır içi: `kod`, **kalın**, *italik*, [bağlantı](adres). Bağlantı şemaları: yalnız http(s), mailto, `/yardim/...`, `#çapa`.
 * Görsel eklentiler: `> 💡` / `> ⚠️` / `> ℹ️` ile başlayan alıntı = bilgi kutusu; başlık ve liste maddesinin başındaki `:ikon-adı:` = ikon;
 * `:::flow` ... `:::` = akış şeması (satır başına bir adım); `:::details Başlık` ... `:::` = kapalı gelen "Teknik ayrıntı" bölümü.
 */

export type Tone = 'tip' | 'warn' | 'info'
export interface FlowStep {
  icon?: string
  text: string
}

export type Block =
  | { kind: 'heading'; level: 1 | 2 | 3 | 4; text: string; id: string; icon?: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'code'; lang: string; text: string }
  | { kind: 'list'; ordered: boolean; items: string[]; icons: (string | undefined)[] }
  | { kind: 'table'; head: string[]; rows: string[][] }
  | { kind: 'quote'; text: string }
  | { kind: 'callout'; tone: Tone; text: string }
  | { kind: 'flow'; steps: FlowStep[] }
  | { kind: 'details'; summary: string; blocks: Block[] }
  | { kind: 'rule' }

/** Türkçe harfleri sadeleştirip adres çapası üretir. */
export function slugify(s: string): string {
  const map: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' }
  return s
    .toLocaleLowerCase('tr')
    .replace(/[çğıöşü]/g, (c) => map[c] ?? c)
    .replace(/`|\*\*|\*/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

const HEADING = /^(#{1,4})\s+(.*?)(?:\s*\{#([a-z0-9-]+)\})?\s*$/
const TABLE_SEP = /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/
const LIST_ITEM = /^\s*(?:[-*]|\d+[.)])\s+(.*)$/

const ICON = /^:([a-z0-9-]+):\s+/
const CALLOUT = /^(💡|⚠️|⚠|ℹ️|ℹ)\s*/
const FENCE_OPEN = /^:::\s*(flow|details)\b\s*(.*?)\s*$/
const FENCE_CLOSE = /^:::\s*$/

/** Metnin başındaki `:ikon-adı:` önekini ayırır. */
export function takeIcon(s: string): { icon?: string; text: string } {
  const m = ICON.exec(s)
  return m ? { icon: m[1], text: s.slice(m[0].length) } : { text: s }
}

const toneOf = (mark: string): Tone => (mark.startsWith('💡') ? 'tip' : mark.startsWith('⚠') ? 'warn' : 'info')

const splitRow = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim())

export function parseMarkdown(md: string): Block[] {
  return parseLines(md.replace(/\r\n?/g, '\n').split('\n'), new Set<string>())
}

function parseLines(lines: string[], used: Set<string>): Block[] {
  const out: Block[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      i++
      continue
    }
    const open = FENCE_OPEN.exec(line)
    if (open) {
      const body: string[] = []
      i++
      while (i < lines.length && !FENCE_CLOSE.test(lines[i])) body.push(lines[i++])
      i++
      if (open[1] === 'flow') {
        const steps = body.map((l) => l.trim()).filter(Boolean).map((l) => takeIcon(l))
        out.push({ kind: 'flow', steps })
      } else out.push({ kind: 'details', summary: open[2] || 'Teknik ayrıntı', blocks: parseLines(body, used) })
      continue
    }
    const fence = /^```\s*([\w-]*)\s*$/.exec(line)
    if (fence) {
      const body: string[] = []
      i++
      while (i < lines.length && !/^```\s*$/.test(lines[i])) body.push(lines[i++])
      i++
      out.push({ kind: 'code', lang: fence[1] ?? '', text: body.join('\n') })
      continue
    }
    const h = HEADING.exec(line)
    if (h) {
      const { icon, text } = takeIcon(h[2])
      let id = h[3] ?? (slugify(text) || 'baslik')
      for (let n = 2; used.has(id); n++) id = `${h[3] ?? (slugify(text) || 'baslik')}-${n}`
      used.add(id)
      out.push({ kind: 'heading', level: h[1].length as 1 | 2 | 3 | 4, text, id, ...(icon ? { icon } : {}) })
      i++
      continue
    }
    if (/^(-{3,}|\*{3,})\s*$/.test(line)) {
      out.push({ kind: 'rule' })
      i++
      continue
    }
    if (line.trimStart().startsWith('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1])) {
      const head = splitRow(line)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i].trimStart().startsWith('|')) rows.push(splitRow(lines[i++]))
      out.push({ kind: 'table', head, rows })
      continue
    }
    if (/^>/.test(line)) {
      const q: string[] = []
      while (i < lines.length && /^>/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ''))
      const joined = q.join(' ')
      const cm = CALLOUT.exec(joined)
      if (cm) out.push({ kind: 'callout', tone: toneOf(cm[1]), text: joined.slice(cm[0].length) })
      else out.push({ kind: 'quote', text: joined })
      continue
    }
    if (LIST_ITEM.test(line)) {
      const ordered = /^\s*\d/.test(line)
      const items: string[] = []
      const icons: (string | undefined)[] = []
      while (i < lines.length && lines[i].trim()) {
        const m = LIST_ITEM.exec(lines[i])
        if (m) {
          const t = takeIcon(m[1])
          items.push(t.text)
          icons.push(t.icon)
        } else if (/^\s{2,}\S/.test(lines[i]) && items.length) items[items.length - 1] += ` ${lines[i].trim()}`
        else break
        i++
      }
      out.push({ kind: 'list', ordered, items, icons })
      continue
    }
    const para: string[] = [line.trim()]
    i++
    while (i < lines.length && lines[i].trim() && !HEADING.test(lines[i]) && !/^```/.test(lines[i]) && !LIST_ITEM.test(lines[i]) && !/^>/.test(lines[i]) && !FENCE_OPEN.test(lines[i]) && !lines[i].trimStart().startsWith('|')) para.push(lines[i++].trim())
    out.push({ kind: 'paragraph', text: para.join(' ') })
  }
  return out
}

/** Satır içi işaretleri atıp düz metin üretir (arama ve başlık özeti için). */
export function plainText(s: string): string {
  return s
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1$2')
}

export interface Section {
  /** Başlık çapası (`#kimlik`). Belge başlığından önceki metin için boş. */
  id: string
  heading: string
  level: number
  /** Başlıktan sonraki düz metin (arama için). */
  text: string
}

/** Belgeyi başlıklara göre bölümlere ayırır; arama ve içindekiler bunu kullanır. */
export function sections(blocks: Block[]): Section[] {
  const out: Section[] = []
  let cur: Section | null = null
  const walk = (list: Block[]) => {
  for (const b of list) {
    if (b.kind === 'details') {
      if (cur) cur.text += ` ${b.summary}`
      walk(b.blocks)
      continue
    }
    if (b.kind === 'heading') {
      cur = { id: b.id, heading: plainText(b.text), level: b.level, text: '' }
      out.push(cur)
      continue
    }
    if (!cur) continue
    const t = b.kind === 'paragraph' || b.kind === 'quote' || b.kind === 'callout' || b.kind === 'code' ? b.text : b.kind === 'list' ? b.items.join(' ') : b.kind === 'flow' ? b.steps.map((x) => x.text).join(' ') : b.kind === 'table' ? [...b.head, ...b.rows.flat()].join(' ') : ''
    cur.text += ` ${plainText(t)}`
  }
  }
  walk(blocks)
  return out
}

export type Safe = { kind: 'internal'; to: string } | { kind: 'anchor'; hash: string } | { kind: 'external'; href: string } | { kind: 'repo' }

/** Bağlantı hedefini sınıflar; bilinmeyen şemalar (javascript:, data: vb.) "repo" sayılır ve tıklanamaz. */
export function classifyHref(href: string): Safe {
  if (href.startsWith('#')) return { kind: 'anchor', hash: href.slice(1) }
  if (/^\/yardim(\/|#|$)/.test(href)) return { kind: 'internal', to: href }
  if (/^(https?:\/\/|mailto:)/i.test(href)) return { kind: 'external', href }
  return { kind: 'repo' }
}


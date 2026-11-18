import sanitizeHtml from 'sanitize-html'

// İçerik süzme (spec-0003 §6, N-4): markdown, TipTap JSON, SVG. Yazarken uygulanır; saklanan içerik süzülmüştür.
// Markdown ayrıştırıcısı yoktur: ham HTML etiketleri ve bağlantı hedefleri kod blokları dışında süzülür. İstemci
// (react-markdown + rehype-sanitize) ikinci kapıdır.

export interface Sanitized {
  text: string
  /** Girdiden farklı mı (NFC/satır sonu normalleştirmesi sayılmaz). */
  changed: boolean
}

/* ---------- URL ---------- */

const NAMED: Record<string, string> = { colon: ':', tab: '\t', newline: '\n', lpar: '(', rpar: ')', sol: '/', bsol: '\\', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", period: '.', comma: ',', semi: ';', excl: '!', num: '#', percnt: '%' }

/** Tarayıcının ayrıştıracağı biçime yaklaşık çözüm: sayısal ve birkaç adlı varlık (noktalı virgülsüz sayısal dahil). */
function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]{1,6});?/gi, (_m, h: string) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d{1,7});?/g, (_m, d: string) => safeChar(parseInt(d, 10)))
    .replace(/&([a-z]{2,8});/gi, (m, n: string) => NAMED[n.toLowerCase()] ?? m)
}
function safeChar(cp: number): string {
  return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''
}

const ALLOWED_SCHEMES = new Set(['http', 'https', 'mailto', 'tel'])
// eslint-disable-next-line no-control-regex
const STRIP = /[\u0000-\u0020\u007f-\u009f\u00ad\u200b-\u200f\u2028\u2029\u2060-\u2064\ufeff\\]/g

/** Bağlantı hedefi güvenli mi: şema izin listesi; göreli, `#` ve `/` ile başlayanlar serbest. */
export function isSafeUrl(raw: string): boolean {
  let v = raw
  for (let i = 0; i < 3; i++) {
    const d = decodeEntities(v)
    if (d === v) break
    v = d
  }
  const s = v.replace(STRIP, '').toLowerCase()
  if (s === '') return true
  const m = /^([a-z][a-z0-9+.-]*):/.exec(s)
  if (!m) return true
  return ALLOWED_SCHEMES.has(m[1]!)
}

/* ---------- markdown ---------- */

const ALLOWED_RAW_TAGS = new Set(['details', 'summary', 'kbd', 'br', 'sub', 'sup', 'mark', 'u', 's', 'ins', 'del', 'abbr'])

const FENCE = /^( {0,3})(`{3,}|~{3,})[^\n]*(?:\n[\s\S]*?^ {0,3}\2[`~]*[ \t]*$|[\s\S]*$)/gm
const INLINE_CODE = /(`+)(?!`)[\s\S]*?[^`]\1(?!`)/g

// Korunan parçalar (izinli etiketler, otomatik bağlantılar, açılı bağlantı hedefleri) süzme sırasında yer tutucuyla saklanır;
// yer tutucu karakterleri girdiden önce atılır, böylece girdi onları taklit edemez.
const PH_OPEN = String.fromCharCode(0xe000)
const PH_CLOSE = String.fromCharCode(0xe001)
const PH_STRIP = new RegExp(`[${PH_OPEN}${PH_CLOSE}]`, 'g')
const PH_RESTORE = new RegExp(`${PH_OPEN}(\\d+)${PH_CLOSE}`, 'g')

function sanitizeTextSegment(text: string): string {
  const kept: string[] = []
  const keep = (v: string): string => `${PH_OPEN}${kept.push(v) - 1}${PH_CLOSE}`
  let t = text.replace(PH_STRIP, '')
  // Açılı bağlantı hedefleri: `](<hedef>)` ve `[x]: <hedef>` (boşluk içerebilir); önce, genel etiket süzmesinden korunur.
  t = t.replace(/(\]\()([ \t]*)<([^<>\n]*)>/g, (_m, open: string, ws: string, dest: string) => (isSafeUrl(dest) ? `${open}${ws}${keep(`<${dest}>`)}` : `${open}${ws}#`))
  t = t.replace(/^( {0,3}\[[^\]\n]+\]:[ \t]*)<([^<>\n]*)>/gm, (_m, head: string, dest: string) => (isSafeUrl(dest) ? `${head}${keep(`<${dest}>`)}` : `${head}#`))
  for (let i = 0; i < 6; i++) {
    const before = t
    // Yorumlar, CDATA, işlem yönergeleri, DOCTYPE.
    t = t.replace(/<!--[\s\S]*?(?:-->|$)/g, '').replace(/<!\[CDATA\[[\s\S]*?(?:\]\]>|$)/g, '').replace(/<\?[\s\S]*?(?:\?>|>|$)/g, '').replace(/<![A-Za-z][^>]*>?/g, '')
    // Otomatik bağlantılar: `<https://…>`, `<a@b.c>`.
    t = t.replace(/<([A-Za-z][A-Za-z0-9+.-]*:[^\s<>]*)>/g, (_m, u: string) => (isSafeUrl(u) ? keep(`<${u}>`) : ''))
    t = t.replace(/<([^\s@<>:]+@[^\s@<>:]+)>/g, (_m, u: string) => keep(`<${u}>`))
    // Etiketler: yalnız öznitelikli olmayan izinli etiketler kalır.
    t = t.replace(/<(\/?)([A-Za-z][A-Za-z0-9-]*)((?:[^<>"']|"[^"]*"|'[^']*')*)>/g, (_m, slash: string, name: string, rest: string) => {
      const n = name.toLowerCase()
      return ALLOWED_RAW_TAGS.has(n) && /^\s*\/?\s*$/.test(rest) ? keep(`<${slash}${n}>`) : ''
    })
    if (t === before) break
  }
  // Kalan her `<harf`, `</`, `<!`, `<?` kaçışlanır (kapanmamış etiketler, yeniden birleşenler).
  t = t.replace(/<(?=[A-Za-z/!?])/g, '&lt;')
  // Bağlantı hedefleri: satır içi bağlantı/görsel ve referans tanımı (açısız biçim).
  t = t.replace(/(\]\()([ \t]*)((?:[^\s()]|\([^\s()]*\))*)/g, (m, open: string, ws: string, dest: string) => (isSafeUrl(dest) ? m : `${open}${ws}#`))
  t = t.replace(/^( {0,3}\[[^\]\n]+\]:[ \t]*)(\S+)/gm, (m, head: string, dest: string) => (isSafeUrl(dest) ? m : `${head}#`))
  return t.replace(PH_RESTORE, (_m, n: string) => kept[Number(n)] ?? '')
}

export function sanitizeMarkdown(input: string): Sanitized {
  const norm = input.normalize('NFC').replace(/\r\n?/g, '\n')
  let out = ''
  let last = 0
  const textPass = (s: string): string => {
    let res = ''
    let li = 0
    for (const m of s.matchAll(INLINE_CODE)) {
      res += sanitizeTextSegment(s.slice(li, m.index)) + m[0]
      li = m.index + m[0].length
    }
    return res + sanitizeTextSegment(s.slice(li))
  }
  for (const m of norm.matchAll(FENCE)) {
    out += textPass(norm.slice(last, m.index)) + m[0]
    last = m.index + m[0].length
  }
  out += textPass(norm.slice(last))
  return { text: out, changed: out !== norm }
}

/** FTS gövdesi: biçim işaretleri ve etiketler atılır, sözcükler kalır. */
export function markdownPlainText(md: string): string {
  return md
    .replace(/```[^\n]*\n?/g, ' ')
    .replace(/<[^>\n]*>/g, ' ')
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1 ')
    .replace(/[#>*_`|~\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/* ---------- TipTap (ProseMirror JSON) ---------- */

const TIPTAP_NODES = new Set(['doc', 'paragraph', 'text', 'heading', 'bulletList', 'orderedList', 'listItem', 'taskList', 'taskItem', 'blockquote', 'codeBlock', 'hardBreak', 'horizontalRule', 'table', 'tableRow', 'tableCell', 'tableHeader', 'image', 'mention'])
const TIPTAP_MARKS = new Set(['bold', 'italic', 'strike', 'code', 'link', 'underline', 'highlight'])
const ATTRS: Record<string, readonly string[]> = {
  heading: ['level'],
  orderedList: ['start'],
  taskItem: ['checked'],
  codeBlock: ['language'],
  image: ['src', 'alt', 'title'],
  link: ['href', 'title'],
  mention: ['id', 'label'],
  tableCell: ['colspan', 'rowspan'],
  tableHeader: ['colspan', 'rowspan'],
}
const URL_ATTRS = new Set(['href', 'src'])
const MAX_DEPTH = 40
const MAX_NODES = 20_000

export class ContentError extends Error {
  constructor(readonly code: 'invalid_json' | 'too_deep' | 'too_large' | 'not_svg' | 'invalid_shape') {
    super(code)
  }
}

function cleanAttrs(owner: string, attrs: unknown): Record<string, unknown> | undefined {
  if (attrs === null || typeof attrs !== 'object' || Array.isArray(attrs)) return undefined
  const allowed = ATTRS[owner] ?? []
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(attrs as Record<string, unknown>)) {
    if (!allowed.includes(k)) continue
    if (typeof v === 'string') {
      if (URL_ATTRS.has(k) && !isSafeUrl(v)) continue
      if (k === 'src' && !/^(https?:\/\/|\/)/i.test(v.trim())) continue
      out[k] = v.slice(0, 2000)
    } else if (typeof v === 'number' || typeof v === 'boolean' || v === null) out[k] = v
  }
  return Object.keys(out).length ? out : undefined
}

export function sanitizeTiptap(input: string): { text: string; changed: boolean; plain: string } {
  let doc: unknown
  try {
    doc = JSON.parse(input)
  } catch {
    throw new ContentError('invalid_json')
  }
  let nodes = 0
  const words: string[] = []
  const walk = (n: unknown, depth: number): Record<string, unknown> | null => {
    if (depth > MAX_DEPTH) throw new ContentError('too_deep')
    if (++nodes > MAX_NODES) throw new ContentError('too_large')
    if (n === null || typeof n !== 'object' || Array.isArray(n)) return null
    const o = n as Record<string, unknown>
    const type = o.type
    if (typeof type !== 'string' || !TIPTAP_NODES.has(type)) return null
    const out: Record<string, unknown> = { type }
    const attrs = cleanAttrs(type, o.attrs)
    if (attrs) out.attrs = attrs
    if (type === 'text') {
      if (typeof o.text !== 'string') return null
      out.text = o.text
      words.push(o.text)
      if (Array.isArray(o.marks)) {
        const marks = o.marks
          .map((m): Record<string, unknown> | null => {
            if (m === null || typeof m !== 'object') return null
            const mt = (m as Record<string, unknown>).type
            if (typeof mt !== 'string' || !TIPTAP_MARKS.has(mt)) return null
            const ma = cleanAttrs(mt, (m as Record<string, unknown>).attrs)
            if (mt === 'link' && !(ma && typeof ma.href === 'string')) return null
            return ma ? { type: mt, attrs: ma } : { type: mt }
          })
          .filter((m): m is Record<string, unknown> => m !== null)
        if (marks.length) out.marks = marks
      }
    }
    if (Array.isArray(o.content)) {
      const c = o.content.map((x) => walk(x, depth + 1)).filter((x): x is Record<string, unknown> => x !== null)
      if (c.length) out.content = c
    }
    return out
  }
  const clean = walk(doc, 0)
  if (!clean || clean.type !== 'doc') throw new ContentError('invalid_shape')
  const text = JSON.stringify(clean)
  const norm = JSON.stringify(doc)
  return { text, changed: text !== norm, plain: words.join(' ').replace(/\s+/g, ' ').trim() }
}

/* ---------- SVG ---------- */

const SVG_TAGS = ['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'defs', 'linearGradient', 'radialGradient', 'stop', 'clipPath', 'title', 'desc']
const SVG_ATTRS = [
  'xmlns', 'viewBox', 'width', 'height', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'd', 'points', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray',
  'stroke-opacity', 'fill-opacity', 'fill-rule', 'clip-rule', 'opacity', 'transform', 'id', 'offset', 'stop-color', 'stop-opacity', 'gradientUnits', 'gradientTransform', 'preserveAspectRatio', 'font-family',
  'font-size', 'font-weight', 'text-anchor', 'dominant-baseline', 'dx', 'dy', 'clip-path', 'version', 'clipPathUnits',
]

export function sanitizeSvg(input: string): Sanitized {
  const root = input.search(/<svg[\s>]/i)
  const last = input.toLowerCase().lastIndexOf('</svg>')
  if (root < 0 || last < root) throw new ContentError('not_svg')
  const out = sanitizeHtml(input.slice(root, last + 6), {
    allowedTags: SVG_TAGS,
    allowedAttributes: { '*': SVG_ATTRS },
    disallowedTagsMode: 'discard',
    parser: { xmlMode: true, lowerCaseTags: false, lowerCaseAttributeNames: false, decodeEntities: true },
  })
    // Dış kaynağa giden url(...) ve javascript: kalıntıları.
    .replace(/url\(\s*(?!['"]?#)[^)]*\)/gi, 'none')
    .replace(/javascript:/gi, '')
    .trim()
  if (!/^<svg[\s>]/.test(out) || !/<\/svg>\s*$/.test(out)) throw new ContentError('not_svg')
  return { text: out, changed: out !== input.trim() }
}

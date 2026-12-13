/**
 * Soru gövdesindeki seçenekleri okur (tablo, "**Seçenekler:**" maddeleri, "## Seçenekler" numaralı liste).
 * Etiket cevap olarak gönderilir ve taslaklar etikete göre eşlenir: etiketler tekil olmalı, şüphede `[]`.
 * Saf; satır tabanlı, regex yok (200.000 karakterlik gövdede doğrusal süre).
 */
export interface BodyOption {
  label: string
  pros: string
  cons: string
  recommended: boolean
}

const MAX_OPTIONS = 12
const MAX_LABEL = 200

const stripMarks = (s: string): string => s.split('**').join('').split('`').join('').trim()
/** En çok MAX_LABEL kod birimi; kesim vekil çiftin ortasına düşerse baştaki yarım vekil atılır. */
function cap(s: string): string {
  if (s.length <= MAX_LABEL) return s
  let end = MAX_LABEL
  const last = s.charCodeAt(end - 1)
  if (last >= 0xd800 && last <= 0xdbff) end--
  return s.slice(0, end).trimEnd()
}

/** CRLF -> LF, kod çitleri (``` ve ~~~) arasındaki satırlar atılır. */
function cleanLines(body: string): string[] {
  const out: string[] = []
  let fence = false
  for (const raw of body.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    const t = line.trimStart()
    if (t.startsWith('```') || t.startsWith('~~~')) {
      fence = !fence
      continue
    }
    if (!fence) out.push(line)
  }
  return out
}

/** Satırda kod dışındaki ilk ": " (veya satır sonu ":") konumu, yoksa -1. */
function colonOutsideCode(s: string): number {
  let inCode = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === '`') inCode = !inCode
    else if (c === ':' && !inCode && (i + 1 === s.length || s[i + 1] === ' ')) return i
  }
  return -1
}

function finish(opts: BodyOption[]): BodyOption[] | null {
  if (opts.length < 2) return null
  if (opts.length > MAX_OPTIONS) return []
  const seen = new Set<string>()
  for (const o of opts) {
    if (o.label === '' || seen.has(o.label)) return []
    seen.add(o.label)
  }
  return opts
}

// ---- (a) tablo ----
function splitRow(line: string): string[] {
  let t = line.trim()
  if (t.startsWith('|')) t = t.slice(1)
  const cells: string[] = []
  let cur = ''
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!
    if (c === '\\' && t[i + 1] === '|') {
      cur += '|'
      i++
    } else if (c === '|') {
      cells.push(cur.trim())
      cur = ''
    } else cur += c
  }
  if (cur.trim() !== '') cells.push(cur.trim())
  return cells
}

const isSeparator = (line: string): boolean => {
  const t = line.trim()
  if (!t.includes('-')) return false
  for (const c of t) if (c !== '|' && c !== '-' && c !== ':' && c !== ' ') return false
  return true
}

/** Üç yazım; hepsi aynı uzunlukta. toLowerCase kullanılmaz: Türkçe İ gibi harfler uzunluğu değiştirip dizini kaydırır. */
const REC_FORMS = ['(önerilen)', '(Önerilen)', '(ÖNERİLEN)']

function takeRec(s: string): { text: string; rec: boolean } {
  let at = -1
  for (const f of REC_FORMS) {
    const i = s.indexOf(f)
    if (i >= 0 && (at < 0 || i < at)) at = i
  }
  if (at < 0) return { text: s.trim(), rec: false }
  return { text: (s.slice(0, at) + s.slice(at + REC_FORMS[0]!.length)).split('  ').join(' ').trim(), rec: true }
}

function parseFirstCell(cell: string): { key: string; extra: string; rec: boolean } {
  const c = cell.trim()
  if (c.startsWith('**')) {
    const end = c.indexOf('**', 2)
    if (end > 1) {
      const inner = takeRec(c.slice(2, end))
      return { key: stripMarks(inner.text), extra: stripMarks(c.slice(end + 2)), rec: inner.rec }
    }
  }
  const sp = c.indexOf(' ')
  const key = sp < 0 ? c : c.slice(0, sp)
  const rest = takeRec(sp < 0 ? '' : c.slice(sp + 1))
  return { key: stripMarks(key), extra: stripMarks(rest.text), rec: rest.rec }
}

function parseTable(lines: string[]): BodyOption[] | null {
  for (let i = 0; i + 1 < lines.length; i++) {
    const line = lines[i]!
    if (!line.includes('|')) continue
    const head = splitRow(line).map(stripMarks)
    if (head[0] !== 'Seçenek' || !isSeparator(lines[i + 1]!)) continue
    const lower = head.map((h) => h.toLowerCase())
    const prosCol = lower.indexOf('ne olur')
    const consCol = lower.indexOf('bedeli')
    const opts: BodyOption[] = []
    for (let j = i + 2; j < lines.length && lines[j]!.includes('|'); j++) {
      const cells = splitRow(lines[j]!)
      if (cells.length === 0) continue
      const first = parseFirstCell(cells[0]!)
      const pros = prosCol > 0 ? stripMarks(cells[prosCol] ?? '') : ''
      const cons = consCol > 0 ? stripMarks(cells[consCol] ?? '') : ''
      const tail = first.extra !== '' ? first.extra : pros
      const full = tail !== '' ? `${first.key} · ${tail}` : first.key
      const label = cap(full)
      opts.push({
        label,
        pros: first.extra === '' && label === full ? '' : pros,
        cons,
        recommended: first.rec,
      })
    }
    return finish(opts)
  }
  return null
}

// ---- (b) "**Seçenekler:**" maddeleri ----
const bulletText = (line: string): string | null => {
  const t = line.trimStart()
  if ((t.startsWith('- ') || t.startsWith('* ') || t.startsWith('+ ')) && t.length > 2) return t.slice(2).trim()
  return null
}

function startsWithLabel(text: string, label: string): boolean {
  const a = text.toLowerCase()
  const l = label.toLowerCase()
  if (l === '' || !a.startsWith(l)) return false
  const next = a[l.length]
  return next === undefined || !/[\p{L}\p{N}]/u.test(next)
}

function parseBullets(lines: string[]): BodyOption[] | null {
  const h = lines.findIndex((l) => stripMarks(l) === 'Seçenekler:')
  if (h < 0) return null
  let i = h + 1
  while (i < lines.length && lines[i]!.trim() === '') i++
  const items: string[] = []
  for (; i < lines.length; i++) {
    const line = lines[i]!
    const b = bulletText(line)
    if (b !== null) items.push(b)
    else if (line.trim() !== '' && /^\s/.test(line) && items.length > 0) items[items.length - 1] += ' ' + line.trim()
    else break
  }
  const opts: BodyOption[] = items.map((it) => {
    const c = colonOutsideCode(it)
    const label = stripMarks(c < 0 ? it : it.slice(0, c))
    return { label: cap(label), pros: c < 0 ? '' : stripMarks(it.slice(c + 1)), cons: '', recommended: false }
  })
  let rec = ''
  for (let k = i; k < lines.length; k++) {
    const t = lines[k]!.trim()
    if (t.startsWith('**Öneri:**')) {
      rec = stripMarks(t.slice('**Öneri:**'.length))
      break
    }
  }
  if (rec !== '') {
    const hits = opts.filter((o) => startsWithLabel(rec, o.label))
    if (hits.length === 1) hits[0]!.recommended = true
  }
  return finish(opts)
}

// ---- (c) "## Seçenekler" numaralı liste ----
function numberedText(line: string): string | null {
  const t = line.trimStart()
  let i = 0
  while (i < t.length && t[i]! >= '0' && t[i]! <= '9') i++
  if (i === 0 || i > 3 || (t[i] !== '.' && t[i] !== ')') || t[i + 1] !== ' ') return null
  return t.slice(i + 2).trim()
}

/** Baştaki ayraçları (`:`, `-`, `—`, boşluk) atar. */
function lead(s: string): string {
  let i = 0
  while (i < s.length && (s[i] === ' ' || s[i] === ':' || s[i] === '-' || s[i] === '—')) i++
  return s.slice(i)
}

const isHeading = (l: string): boolean => l.trimStart().startsWith('#')

function parseNumbered(lines: string[]): BodyOption[] | null {
  const h = lines.findIndex((l) => isHeading(l) && l.trim().split('#').join('').trim() === 'Seçenekler')
  if (h < 0) return null
  const opts: BodyOption[] = []
  let started = false
  for (let i = h + 1; i < lines.length; i++) {
    const line = lines[i]!
    if (line.trim() === '') continue
    const n = numberedText(line)
    if (n === null) {
      if (started && /^\s/.test(line) && !isHeading(line)) continue
      break
    }
    started = true
    let label: string
    let rest: string
    if (n.startsWith('**') && n.indexOf('**', 2) > 1) {
      const end = n.indexOf('**', 2)
      label = n.slice(2, end)
      rest = n.slice(end + 2).trim()
    } else {
      const d = n.indexOf(' — ')
      label = d < 0 ? n : n.slice(0, d)
      rest = d < 0 ? '' : n.slice(d + 1).trim()
    }
    rest = lead(rest)
    let recommended = false
    if (rest.startsWith('*önerim*')) {
      recommended = true
      rest = lead(rest.slice('*önerim*'.length))
    }
    opts.push({ label: cap(stripMarks(label)), pros: stripMarks(rest), cons: '', recommended })
  }
  return finish(opts)
}

/** Sıra: tablo, (b), (c). İlk biçimde en az 2 madde varsa o döner; 12'den çok veya belirsizse `[]`. */
export function bodyOptions(body: string): BodyOption[] {
  const lines = cleanLines(body)
  for (const parse of [parseTable, parseBullets, parseNumbered]) {
    const r = parse(lines)
    if (r !== null) return r
  }
  return []
}

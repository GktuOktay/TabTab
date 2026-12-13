// Arama vurgusu ÖZGÜN metin üzerinde yapılır (spec-0003 S-7, Türkçe). FTS dizini ı->i, İ->I katlanmış metin tutar ve
// tokenizer aksanı/büyük harfi indirger; bu yüzden FTS'in kendi `snippet()` çıktısı "kullanıcı"yı "kullanici" gösterirdi.
// Burada her özgün karakter eşleşme biçimine (ı/İ, aksan, küçük harf) katlanır, katlanmış karakterden özgün konuma
// ofset eşlemesi tutulur; eşleşen sözcüğün aralığı özgün metne geri taşınıp `[[ ]]` ile işaretlenir.

const WORD = /[\p{L}\p{N}]/u

/** Tek karakteri eşleşme biçimine indirger: ı/İ, aksan sökümü, küçük harf. Boş dizi dönebilir (yalnız birleştirici işaret). */
function foldChar(ch: string): string {
  return ch
    .replace(/ı/g, 'i')
    .replace(/İ/g, 'I')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
}

/** Sorgudan eşleşme sözcükleri (FTS sorgusuyla aynı bölme: harf/rakam, en çok 8). */
export function queryTerms(q: string): string[] {
  const out: string[] = []
  for (const m of q.normalize('NFC').matchAll(/[\p{L}\p{N}]+/gu)) out.push([...m[0]].map(foldChar).join(''))
  return out.filter((t) => t.length > 0).slice(0, 8)
}

/** Belirteç tek karakter mi (UTF-16 uzunluğu değil, kod noktası sayısı: vekil çift 1 sayılır). */
export const isOneChar = (t: string): boolean => [...t].length === 1

export interface Range {
  start: number
  end: number
}

/** Katlanmış sözcük özgün metinde [start,end) UTF-16 aralığına eşlenir; sözcük bir terimle eşleşirse (son terim önek) döner. */
export function highlightRanges(text: string, terms: readonly string[]): Range[] {
  if (!terms.length) return []
  const last = terms.length - 1
  // CB-6: sorgu tek belirteç ve tek karakterse yalnız tam sözcük (FTS `"x"` ile aynı kural).
  const exact = terms.length === 1 && isOneChar(terms[0]!)
  const out: Range[] = []
  let word = ''
  let wStart = -1
  let wEnd = -1
  const flush = (): void => {
    if (word && terms.some((t, i) => word === t || (i === last && !exact && word.startsWith(t)))) out.push({ start: wStart, end: wEnd })
    word = ''
    wStart = -1
  }
  let i = 0
  for (const ch of text) {
    const len = ch.length
    const f = foldChar(ch)
    if (f === '') {
      // birleştirici işaret: sözcüğü böler değil, sürdürür
      if (word) wEnd = i + len
    } else if (WORD.test(f[0]!) || WORD.test(ch)) {
      if (wStart < 0) wStart = i
      word += f
      wEnd = i + len
    } else flush()
    i += len
  }
  flush()
  return out
}

const esc = (s: string): string => s.replace(/\[\[/g, '[ [').replace(/\]\]/g, '] ]')

function render(text: string, ranges: readonly Range[], from: number, to: number): string {
  let out = ''
  let pos = from
  for (const r of ranges) {
    if (r.end <= from || r.start >= to) continue
    const s = Math.max(r.start, from)
    const e = Math.min(r.end, to)
    out += esc(text.slice(pos, s)) + '[[' + text.slice(s, e) + ']]'
    pos = e
  }
  return out + esc(text.slice(pos, to))
}

const collapse = (s: string): string => s.replace(/\s+/g, ' ').trim()

/** Tüm metni işaretler (başlık için). */
export function markText(text: string, terms: readonly string[]): string {
  return collapse(render(text, highlightRanges(text, terms), 0, text.length))
}

/** İlk eşleşme çevresinde ~width karakterlik parça; eşleşme yoksa metnin başı. Kesik uçlara `…` konur. */
export function makeSnippet(text: string, terms: readonly string[], width = 180): string {
  const ranges = highlightRanges(text, terms)
  if (!ranges.length) {
    const head = collapse(text.slice(0, width))
    return text.length > width ? head + '…' : head
  }
  const first = ranges[0]!
  let start = Math.max(0, first.start - 50)
  if (start > 0) {
    const sp = text.lastIndexOf(' ', start)
    if (sp >= 0 && sp >= start - 20) start = sp + 1
    else if (/[\uDC00-\uDFFF]/.test(text[start] ?? '')) start += 1
  }
  let end = Math.min(text.length, Math.max(first.end, start + width))
  // sözcük ortasından kesme: kesilen eşleşmeyi tamamla
  for (const r of ranges) if (r.start < end && r.end > end) end = r.end
  const body = collapse(render(text, ranges, start, end))
  return (start > 0 ? '…' : '') + body + (end < text.length ? '…' : '')
}

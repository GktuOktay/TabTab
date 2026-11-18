/** Oluşturma doğrulaması (K-13) ve spec metni doğrulaması (K-32, KA-33). Değer değil, yol ve kod raporlar. */
import { normalizeBody } from '../hash.js'
import { deny, ok, type FieldIssue, type Result } from '../result.js'

const DATE = /^\d{4}-\d{2}-\d{2}$/

const invalid = (reason: string, path: string, code: string) => deny('validation_failed', reason, { fields: [{ path, code }] })

/** Proje var mı. */
export const checkProject = (projects: ReadonlyArray<{ id: string }>, projectId: string): Result =>
  projects.some((p) => p.id === projectId) ? ok() : invalid('Proje bulunamadı.', 'projectId', 'not_found')

/** Başlık/ad boş değil (trim). */
export const checkTitle = (title: string | undefined, what = 'Başlık', path = 'title'): Result => (title?.trim() ? ok() : invalid(`${what} boş olamaz.`, path, 'required'))

/** Tarih aralığı: `YYYY-AA-GG` ve `end >= start`. */
export function checkRange(start: string | undefined, end: string | undefined): Result {
  if (!DATE.test(start ?? '') || !DATE.test(end ?? '')) return invalid('Başlangıç ve bitiş tarihi (YYYY-AA-GG) zorunlu.', 'start', 'bad_date')
  return (end as string) < (start as string) ? invalid('Bitiş, başlangıçtan önce olamaz.', 'end', 'range') : ok()
}

/** Referans verilen kayıt aynı projede var mı (spec/durum/cycle/modül/etiket). */
export function checkRef(list: ReadonlyArray<{ id: string; projectId?: string }>, id: string | null | undefined, projectId: string, path: string, what: string): Result {
  if (id === null || id === undefined) return ok()
  return list.some((x) => x.id === id && (x.projectId === undefined || x.projectId === projectId)) ? ok() : invalid(`${what} bulunamadı (${id}).`, path, 'not_found')
}

/** Sırayla çalışır, ilk reddi döner. */
export function firstDeny(...checks: Result[]): Result {
  return checks.find((c) => !c.ok) ?? ok()
}

/** İlk reddi `null`-aware verir: reddedilen yoksa null (store yardımcısı). */
export const denied = (r: Result): r is Extract<Result, { ok: false }> => !r.ok

/** Yorum metni boş değil (K-19). */
export const checkComment = (text: string | undefined): Result => (text?.trim() ? ok() : invalid('Yorum boş olamaz.', 'text', 'required'))

/* ---------- K-32: spec gövdesi ve başlığı ---------- */

/** U+200B..U+200F, U+202A..U+202E, U+2066..U+2069, U+2060..U+2064, U+FEFF ve Cc/Cf (`\n`, `\t` hariç). */
const HIDDEN = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\u2060-\u2064\uFEFF]|[\p{Cc}\p{Cf}]/gu
/** Ham HTML: `<` + (harf | `/` | `!` | `?`): etiket ve `<!--` yorumu; kod bloklarında da (kaçış: `&lt;`). */
const RAW_HTML = /<[A-Za-z/!?]/g

export interface HiddenHit {
  /** Karakter (UTF-16) konumu normalleştirilmiş metinde. */
  index: number
  /** `U+200B` ya da `html`. */
  kind: string
  line: number
  column: number
}

export function findHidden(text: string): HiddenHit[] {
  const hits: HiddenHit[] = []
  const pos = (i: number) => {
    const before = text.slice(0, i)
    const line = before.split('\n').length
    return { line, column: i - (before.lastIndexOf('\n') + 1) + 1 }
  }
  for (const m of text.matchAll(HIDDEN)) {
    const ch = m[0]
    if (ch === '\n' || ch === '\t') continue
    hits.push({ index: m.index, kind: `U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`, ...pos(m.index) })
  }
  for (const m of text.matchAll(RAW_HTML)) hits.push({ index: m.index, kind: 'html', ...pos(m.index) })
  return hits.sort((a, b) => a.index - b.index)
}

/**
 * K-32: gizli/bidi karakter ve ham HTML reddedilir (`422 hidden_characters`, konumla).
 * Başarıda depolanacak metin döner: NFC + `\n` (`bodyHash` bu baytlardan alınır).
 */
export function validateSpecText(text: string, field: 'body' | 'title' = 'body'): Result<{ text: string }> {
  const normalized = normalizeBody(text)
  const hits = findHidden(normalized)
  if (hits.length) {
    const first = hits[0]
    const fields: FieldIssue[] = hits.slice(0, 20).map((h) => ({ path: `${field}@${h.line}:${h.column}`, code: h.kind }))
    return deny('hidden_characters', `${field === 'body' ? 'Spec gövdesinde' : 'Başlıkta'} izin verilmeyen karakter (${first.kind}) satır ${first.line}, sütun ${first.column}.`, { fields })
  }
  return ok({ text: normalized })
}

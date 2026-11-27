import type { BsPage, Meta } from './bookstack.js'

// BookStack sayfa sınıflandırma kuralları (saf işlevler): aktarım (`bookstack.ts`) ve onarım (`repair.ts`) AYNI kuralı kullanır.
// ADR-0009: dışarıda imzalı görünen spec TabTab'ta imzalı sayılmaz (yalnız `external_*` işareti); inceleme sayfaları spec değil rapor;
// verilmiş karar `accepted` (kaynak zamanıyla); genel başlıklı karar gövdesinden başlık türetir.

/** Harf/rakam dışını atar, Türkçe harfleri ASCII'ye indirir, büyük harfe çevirir (`norm` ile aynı). */
const n = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ı/g, 'i')
    .replace(/İ/g, 'I')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()

/* ---------- tarih ---------- */

const latest = (xs: Array<string | undefined>): string | null => {
  const ok = xs.filter((x): x is string => typeof x === 'string' && x !== '' && !Number.isNaN(Date.parse(x)))
  return ok.length ? ok.reduce((a, b) => (Date.parse(a) >= Date.parse(b) ? a : b)) : null
}

/** Sayfanın kaynak zamanı: son güncelleme → son revizyon → oluşturma → son yorum (yoksa null). */
export function pageSourceDate(p: BsPage): string | null {
  return latest([p.updated_at]) ?? latest((p.revisions ?? []).map((r) => r.created_at)) ?? latest([p.created_at]) ?? latest((p.comments ?? []).map((c) => c.created_at))
}

/* ---------- imza durumu ---------- */

export interface ExternalSignature {
  status: 'signed' | 'signable'
  /** Kaynak zamanı (ISO); bilinmiyorsa null. */
  at: string | null
  /** Hangi işaretten çıkarıldı (rapor/denetim için). */
  evidence: string
}

const SIGNED = /IMZALANDI|IMZALI$|IMZALIDIR|SIGNED|IMZAATILDI/
const SIGNABLE = /IMZALANABILIR|IMZAYAHAZIR|SIGNABLE|IMZABEKLIYOR/
const SIGN_WORD = /IMZALIYORUM/

const strength = (s: string): 'signed' | 'signable' | null => {
  const k = n(s)
  if (SIGNABLE.test(k)) return 'signable'
  if (SIGNED.test(k)) return 'signed'
  return null
}

/**
 * BookStack'te imzalı/imzalanabilir göründüğünü başlık, `masa` durumu, etiket ya da CEO'nun `İMZALIYORUM` yorumundan çıkarır.
 * Sonuç yalnız bilgi amaçlıdır; imza OLUŞTURMAZ (ADR-0009). `ceoName` verilirse `İMZALIYORUM` yorumu yalnız o yazardan sayılır.
 */
export function externalSignature(page: BsPage, meta: Meta, opts: { ceoName?: string } = {}): ExternalSignature | null {
  const hits: Array<{ status: 'signed' | 'signable'; evidence: string; at?: string | null }> = []
  const t = strength(page.name)
  if (t) hits.push({ status: t, evidence: 'başlık' })
  const d = meta.durum ? strength(meta.durum) : null
  if (d) hits.push({ status: d, evidence: 'masa durumu' })
  for (const tag of page.tags ?? []) {
    const s = strength(`${tag.name} ${tag.value ?? ''}`)
    if (s) hits.push({ status: s, evidence: `etiket #${tag.name}` })
  }
  for (const c of page.comments ?? []) {
    const txt = (c.text ?? c.html?.replace(/<[^>]*>/g, '') ?? '').trim()
    if (!SIGN_WORD.test(n(txt)) || n(txt).length > 24) continue
    if (opts.ceoName && n(c.author) !== n(opts.ceoName)) continue
    hits.push({ status: 'signed', evidence: 'İMZALIYORUM yorumu', ...(c.created_at ? { at: c.created_at } : {}) })
  }
  if (hits.length === 0) return null
  const signed = hits.filter((h) => h.status === 'signed')
  const best = signed.find((h) => h.at) ?? signed[0] ?? hits[0]!
  const at = best.at ?? pageSourceDate(page)
  return { status: best.status, at, evidence: best.evidence }
}

/* ---------- inceleme sayfaları ---------- */

// Spec kitabına konmuş ama spec olmayan sayfalar (eleştiri, görüş, inceleme, tarama, scout, uygulama notu, sapma kaydı, AppSec delta).
const REVIEW_RE = /ELESTIRI|GORUS|INCELEME|TARAMA|SCOUT|UYGULAMANOTU|SAPMAKAYD|APPSECDELTA|DELTAAPPSEC|^APPSEC/

export function isReviewPage(name: string): boolean {
  return REVIEW_RE.test(n(name))
}

const SPEC_NO_RE = /^\s*spec\s*-?\s*0*(\d+)\b/i
/** Başlıktaki spec numarası (`spec-0007 · …`). */
export function specNoOfName(name: string): number | null {
  const m = SPEC_NO_RE.exec(name)
  return m ? Number(m[1]) : null
}

/** İncelemenin konusu olan spec numarası: önce başlık, yoksa gövdenin ilk bölümündeki ilk `spec-NNNN` anması. */
export function reviewedSpecNo(name: string, body: string): number | null {
  const t = specNoOfName(name)
  if (t !== null) return t
  const m = /\bspec\s*-?\s*0*(\d{1,4})\b/i.exec(body.slice(0, 800))
  return m ? Number(m[1]) : null
}

/* ---------- karar ---------- */

export type DecisionVerdict = 'accepted' | 'proposed' | 'other'

const PROPOSED_RE = /ONERILDI|ONERI(ASAMASINDA)?$|TASLAK|PROPOSED|DRAFT|BEKLIYOR/
const OTHER_RE = /REDDEDILDI|REJECTED|SUPERSEDED|GECERSIZ|IPTAL|YERINEGECTI|KALDIRILDI/

/**
 * BookStack'teki karar sayfası verilmiş karar sayılır (`accepted`); kaynak açıkça başka diyorsa işaret kazanır:
 * `masa` durumu, gövdedeki "Durum:" satırı ya da "öneri aşamasında" ifadesi. `other` (reddedildi/geçersiz): kayıt `proposed` kalır
 * ve onarım raporunda uyarı olur (TabTab'ta karşılığı olmayan durum).
 */
export function decisionVerdict(page: BsPage, meta: Meta, body: string): DecisionVerdict {
  const signals: string[] = []
  if (meta.durum) signals.push(n(meta.durum))
  for (const tag of page.tags ?? []) if (n(tag.name) === 'DURUM' || n(tag.name) === 'STATUS') signals.push(n(tag.value ?? ''))
  const line = /(?:^|\n)\s*(?:[*_>#\s-]*)(?:durum|status)(?:[*_]*)\s*:\s*([^\n]+)/i.exec(body)
  if (line) signals.push(n(line[1]!))
  for (const s of signals) if (OTHER_RE.test(s)) return 'other'
  for (const s of signals) if (PROPOSED_RE.test(s)) return 'proposed'
  if (/öneri aşamas|henüz karar verilmedi|karar bekliyor/i.test(body)) return 'proposed'
  return 'accepted'
}

const GENERIC_TITLES = new Set(['', 'KARAR', 'KARARKAYDI', 'KARARKAYIT', 'KARARLAR', 'ADR', 'DECISION', 'DECISIONRECORD', 'BASLIKSIZ', 'KAYIT'])
const GENERIC_HEADINGS = new Set(['KARAR', 'KARARKAYDI', 'KARARKAYIT', 'ADR', 'DECISION', 'DECISIONRECORD', 'BAGLAM', 'CONTEXT', 'DURUM', 'STATUS', 'OZET', 'SUMMARY', 'ETIKETLER', 'ARKAPLAN', 'GIRIS'])

export const isGenericDecisionTitle = (title: string): boolean => GENERIC_TITLES.has(n(title.replace(/^\s*(?:ADR|D|KARAR)\s*-?\s*\d+\s*[·\-–—:.]?\s*/i, ''))) || GENERIC_TITLES.has(n(title))

const plain = (s: string): string =>
  s
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`>#]/g, '')
    .replace(/^\s*[-+]\s+/, '')
    .replace(/^\s*\d+[.)]\s+/, '')
    .replace(/^\s*(?:ADR|KARAR|D)\s*-?\s*\d+\s*[·\-–—:.]\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()

const clipTitle = (s: string, max = 120): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s)

/**
 * Genel başlıklı ("Karar Kaydı") kararın anlamlı başlığı: gövdenin ilk (genel olmayan) başlığı, yoksa ilk cümlesi. Bulunamazsa null.
 */
export function deriveDecisionTitle(title: string, body: string): string | null {
  if (!isGenericDecisionTitle(title)) return null
  const lines = body.split('\n')
  for (const raw of lines) {
    const h = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(raw)
    if (!h) continue
    const text = plain(h[1]!)
    if (text !== '' && !GENERIC_HEADINGS.has(n(text))) return clipTitle(text)
  }
  for (const raw of lines) {
    const line = raw.trim()
    if (line === '' || /^#{1,6}\s/.test(line) || /^(?:[*_>\s-]*)(?:durum|status|etiketler|tarih)(?:[*_]*)\s*:/i.test(line) || /^[-|=]{3,}/.test(line) || /^```/.test(line) || /^\|/.test(line)) continue
    const text = plain(line)
    if (text === '') continue
    const sentence = /^(.+?[.!?])(?:\s|$)/.exec(text)?.[1] ?? text
    return clipTitle(sentence.replace(/[.!?]+$/, ''))
  }
  return null
}

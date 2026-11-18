/**
 * Sohbet kuralları (spec-0002 K-41, K-42). Saf: I/O yok.
 * Arındırma reddetmez, etkisizleştirir (ajan `Array<string>` yazabilir): gizli/bidi/kontrol karakterleri çıkar,
 * ham HTML başlangıcı `&lt;` olur. İstemci ayrıca HTML yorumlamadan işler.
 */
import { normalizeBody } from './hash.js'
import { deny, ok, type Result } from './result.js'

export const CHAT_TEXT_MAX = 4000

const HIDDEN = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\u2060-\u2064\uFEFF]|[\p{Cc}\p{Cf}]/gu
const RAW_HTML = /<(?=[A-Za-z/!?])/g

export function sanitizeChatText(text: string): string {
  return normalizeBody(text)
    .replace(HIDDEN, (ch) => (ch === '\n' || ch === '\t' ? ch : ''))
    .replace(RAW_HTML, '&lt;')
    .trim()
}

/** K-40/K-41: arındırılmış metin boş değil ve sınırı aşmıyor. */
export function validateChatText(text: string): Result<{ text: string }> {
  const clean = sanitizeChatText(text)
  if (clean.length === 0) return deny('validation_failed', 'Mesaj boş olamaz.', { fields: [{ path: 'text', code: 'required' }] })
  if (clean.length > CHAT_TEXT_MAX) return deny('validation_failed', `Mesaj ${CHAT_TEXT_MAX} karakteri aşamaz.`, { fields: [{ path: 'text', code: 'too_long' }] })
  return ok({ text: clean })
}

/** `@ajan-id` bahisleri (yalnız `known` içindekiler), ilk görünme sırasıyla. */
export function extractMentions(text: string, known: ReadonlySet<string>): string[] {
  const out: string[] = []
  for (const m of text.matchAll(/(?:^|[\s(])@([A-Za-z0-9][A-Za-z0-9_-]{0,63})/g)) {
    const id = m[1]!
    if (known.has(id) && !out.includes(id)) out.push(id)
  }
  return out
}

/** WP-13: metinde `@ceo` bahsi var mı (büyük/küçük harf duyarsız; kelime sınırı gözetilir). */
export function mentionsCeo(text: string): boolean {
  return /(?:^|[\s(])@ceo(?![A-Za-z0-9_-])/i.test(text)
}

/** Kayıt anahtarı adayları: `SR-12`, `SR-S3`, `SR-D1`, `SR-B1`, `SR-ONY1`, `spec-0003` (ilk görünme sırasıyla, en çok 10). */
export function extractKeyCandidates(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(/(?<![A-Za-z0-9-])(?:[A-Z][A-Z0-9]{1,9}-(?:ONY|DOK|S|D|B)?\d+|spec-\d{4})(?![A-Za-z0-9-])/g)) {
    if (!out.includes(m[0])) out.push(m[0])
    if (out.length >= 10) break
  }
  return out
}

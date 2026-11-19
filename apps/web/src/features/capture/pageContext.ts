import { useEffect } from 'react'

// Hızlı yakalama bağlamı (WP-10): açık sayfanın rotası, açık kayıt ve seçili metin.

export type ContextRecordType = 'issue' | 'question' | 'document' | 'spec' | 'decision' | 'delivery'

const SECTIONS: Record<string, ContextRecordType> = { isler: 'issue', sorular: 'question', belgeler: 'document', specler: 'spec', kararlar: 'decision' }
const NOT_RECORDS = new Set(['cycle', 'moduller'])

/** `/isler/SRI-12` → `{ issue, SRI-12 }`. Liste sayfalarında ve bilinmeyen yollarda `null`. */
export function recordOfPath(pathname: string): { recordType: ContextRecordType; recordRef: string } | null {
  const m = /^\/([a-z]+)\/([^/]+)\/?$/.exec(pathname)
  if (!m) return null
  const type = SECTIONS[m[1]!]
  const ref = decodeURIComponent(m[2]!)
  if (!type || NOT_RECORDS.has(ref)) return null
  return { recordType: type, recordRef: ref.slice(0, 64) }
}

const KEEP_MS = 2 * 60_000
let last = { text: '', at: 0 }

/** Sayfada seçilen metni izler: komut paleti açılınca odak alan değişir ve seçim kaybolur, bu yüzden son seçim saklanır. */
export function useSelectionTracking(): void {
  useEffect(() => {
    const on = () => {
      const s = document.getSelection()
      const t = s && !s.isCollapsed ? s.toString().trim() : ''
      if (t) last = { text: t.slice(0, 4000), at: Date.now() }
    }
    document.addEventListener('selectionchange', on)
    return () => document.removeEventListener('selectionchange', on)
  }, [])
}

/** Yakalama için seçili metin: şu an seçili olan, yoksa son 2 dakikadaki son seçim. Saf okuma: render sırasında çağrılabilir
 *  (React atılan/yeniden başlayan render'da başlatıcıyı tekrar çalıştırır; burada unutmak seçimi ikinci çalıştırmada yitirirdi). */
export function readSelectedText(): string {
  const s = document.getSelection()
  const now = s && !s.isCollapsed ? s.toString().trim() : ''
  const t = now || (Date.now() - last.at < KEEP_MS ? last.text : '')
  return t.slice(0, 4000)
}

/** Seçim yakalamaya alındıktan sonra (diyalog yerleşince) unutulur: sonraki yakalamaya sızmaz. */
export function forgetSelectedText(): void {
  last = { text: '', at: 0 }
}

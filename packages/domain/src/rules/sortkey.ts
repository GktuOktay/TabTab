/**
 * Kesirli dizin (Kanban elle sıralama). Anahtarlar `0-9a-z` alfabesiyle sözlük sırasında karşılaştırılır; anahtar hiçbir
 * zaman `0` ile bitmez, böylece iki anahtar arasında her zaman yenisi üretilebilir. Saf, sunucu ve ön yüz paylaşır.
 */
const ALPHA = '0123456789abcdefghijklmnopqrstuvwxyz'
const BASE = ALPHA.length

const digit = (s: string, i: number): number => (i < s.length ? ALPHA.indexOf(s[i]!) : 0)

/** `a` < `b` olacak şekilde aralarında bir anahtar döndürür. `a` boş = alt sınır yok; `b` boş = üst sınır yok. */
export function midKey(a: string, b: string): string {
  if (b !== '' && a >= b) throw new Error('midKey: a < b olmalı')
  let out = ''
  const lowTight = true
  let highTight = b !== ''
  for (let i = 0; ; i++) {
    const lo = lowTight ? digit(a, i) : 0
    const hi = highTight ? digit(b, i) : BASE
    if (hi - lo > 1) {
      out += ALPHA[Math.floor((lo + hi) / 2)]
      return out
    }
    // Ortası yok: alt basamağı alıp devam et; üst sınır bu basamakta aşıldıysa artık serbest.
    out += ALPHA[lo]
    if (hi - lo === 1) highTight = false
  }
}

/** Sıra anahtarı olmayan iş (eski kayıt, mock) için `sequence`'ten türetilen anahtar; sunucu geri doldurmasıyla aynı. */
export const issueSortKey = (i: { sortKey?: string | undefined; sequence: number }): string => i.sortKey || `${String(i.sequence).padStart(8, '0')}5`

/** Boş olmayan ve `0` ile bitmeyen `[0-9a-z]` dizisi. */
export const isSortKey = (s: string): boolean => /^[0-9a-z]*[1-9a-z]$/.test(s)

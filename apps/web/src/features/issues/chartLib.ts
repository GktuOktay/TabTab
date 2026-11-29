import type { Issue } from '@tabtab/domain'
import { parseYmd } from './model'

const MONTH = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara']
export const rangeLabel = (a: string, b: string) => {
  const x = parseYmd(a)
  const y = parseYmd(b)
  return `${x.getDate()} ${MONTH[x.getMonth()]} – ${y.getDate()} ${MONTH[y.getMonth()]} ${y.getFullYear()}`
}

/** İşin tamamlanma günü: etkinlikteki son "Tamam" geçişi, yoksa güncellenme. */
export function doneDate(i: Issue): string {
  const a = [...i.activity].reverse().find((x) => x.field === 'Durum' && x.to === 'Tamam')
  return (a?.at ?? i.updatedAt).slice(0, 10)
}

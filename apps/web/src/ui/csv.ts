/**
 * CSV dışa aktarma (WP-15). UTF-8 + BOM (Excel Türkçe karakterleri doğru okur), ayraç `;` (tr-TR Excel varsayılanı).
 * Formül enjeksiyonu: metin hücresi `=`, `+`, `-`, `@`, sekme ya da CR ile başlıyorsa önüne `'` eklenir.
 */

export const CSV_BOM = '﻿'
export const CSV_SEPARATOR = ';'

const FORMULA_START = /^[=+\-@\t\r]/
const NEEDS_QUOTES = /[";\r\n]/

/** Tek hücre: `null`/`undefined` boş; sayı ve boole olduğu gibi (negatif sayı formül sayılmaz); metin formül kaçışı + tırnak. */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  let s = value instanceof Date ? value.toISOString() : String(value)
  if (FORMULA_START.test(s)) s = `'${s}`
  return NEEDS_QUOTES.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export interface CsvColumn<T> {
  /** Türkçe başlık. */
  header: string
  value: (row: T) => unknown
}

/** Sütunlar ve satırlar -> CSV metni (BOM + CRLF). */
export function toCsv<T>(columns: readonly CsvColumn<T>[], rows: readonly T[]): string {
  const head = columns.map((c) => csvCell(c.header)).join(CSV_SEPARATOR)
  const body = rows.map((r) => columns.map((c) => csvCell(c.value(r))).join(CSV_SEPARATOR))
  return CSV_BOM + [head, ...body].join('\r\n') + '\r\n'
}

/** Tarayıcıda dosya indirir. Nesne adresi hemen serbest bırakılır (indirme başlamış olur). */
export function downloadCsv(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

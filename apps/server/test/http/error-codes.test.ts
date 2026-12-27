import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { STATUS_BY_CODE } from '@tabtab/api-contract'

// spec-0027 CB-5: sunucuda sabit yazılan her hata kodu sözleşmede, aynı durumla bulunmalı.
const CALL = /\b(?:AppError|problemBody)\(\s*(\d{3})\s*,\s*['"`]([^'"`]*)['"`]|(?<![.\w])conflict\(\s*['"`]([^'"`]*)['"`]/g

function checkCodes(file: string, text: string): { found: number; errors: string[] } {
  const known: Partial<Record<string, number>> = STATUS_BY_CODE
  const errors: string[] = []
  let found = 0
  for (const m of text.matchAll(CALL)) {
    found++
    const status = Number(m[1] ?? 409)
    const code = (m[2] ?? m[3])!
    if (known[code] !== status) errors.push(`${file}: ${code} ${status} (sözleşme: ${known[code] ?? 'yok'})`)
  }
  return { found, errors }
}

describe('sunucu hata kodları sözleşmede', () => {
  it('denetim liste dışı kodu ve yanlış durumu bildirir; çok satırlı çağrıyı okur', () => {
    const sample = `throw new AppError(409, 'nope', 'x')
      problemBody(
        400,
        'not_found', 'x', 'y')
      throw conflict('also_nope', 'x')
      throw conflict('rule_violation', 'x')
      repo.conflict('ignored')`
    expect(checkCodes('s.ts', sample)).toEqual({
      found: 4,
      errors: ['s.ts: nope 409 (sözleşme: yok)', 's.ts: not_found 400 (sözleşme: 404)', 's.ts: also_nope 409 (sözleşme: yok)'],
    })
  })

  it('apps/server/src taraması temiz', () => {
    const src = fileURLToPath(new URL('../../src', import.meta.url))
    const results = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.ts'))
      .map((f) => checkCodes(f, readFileSync(join(src, f), 'utf8')))
    // Boş tarama geçmesin.
    expect(results.reduce((n, r) => n + r.found, 0)).toBeGreaterThan(100)
    expect(results.flatMap((r) => r.errors)).toEqual([])
  })
})

// AC-2 yardımcısı. SQL'i teste kopyalama, kaynaktan oku:  const [sql] = sourceSql('core/rowops.ts', 'project_counter')
// const { constant } = checkInsert(sql!, ['p', 'issue', 1], [/* her CHECK için onu bozan tam parametre dizisi */])
// checkInsert: ikinci ekleme satır artırmaz; parametreyle üretilebilen her NOT NULL ve CHECK ihlali hata verir (FK kapalı).
// Dönen `constant`: değeri SQL'de sabit olduğu için üretilemeyenler; testte adıyla yaz: expect(constant).toEqual([...]).
// Yalnız `INSERT INTO t (sütunlar) VALUES (...)` ve konumsal `?` desteklenir.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import ts from 'typescript'
import { tempDb } from '../testdb.js'

/** Kaynaktaki dize, şablon (`${...}` yerine `§`) ve düzenli ifade metinleri; ayrıca `lastInsertRowid` adı. Yorumlar girmez. */
export function sourceTexts(code: string): string[] {
  const out: string[] = []
  const visit = (n: ts.Node): void => {
    if (ts.isStringLiteralLike(n) || ts.isRegularExpressionLiteral(n)) out.push(n.text)
    else if (ts.isTemplateExpression(n)) out.push(n.head.text + n.templateSpans.map((s) => `§${s.literal.text}`).join(''))
    else if (ts.isIdentifier(n) && n.text === 'lastInsertRowid') out.push(n.text)
    ts.forEachChild(n, visit)
  }
  visit(ts.createSourceFile('x.ts', code, ts.ScriptTarget.Latest, true))
  return out
}

/** `apps/server/src/<file>` içinde `table` tablosuna yazan INSERT metinleri, kaynak sırasıyla. */
export function sourceSql(file: string, table: string): string[] {
  const re = new RegExp(`\\bINSERT\\b[\\s\\S]*?\\bINTO\\s+${table}\\b`, 'i')
  const found = sourceTexts(readFileSync(new URL(`../../../src/${file}`, import.meta.url), 'utf8')).filter((t) => re.test(t))
  assert(found.length > 0, `${file}: ${table} için INSERT yok`)
  return found
}

/** Parantez ve tırnak dışındaki virgüllerden böler. */
const split = (s: string): string[] => {
  const out = ['']
  let depth = 0
  for (const m of s.match(/'[^']*'|[(),]|[^'(),]+/g) ?? []) {
    if (m === '(') depth++
    if (m === ')') depth--
    if (m === ',' && depth === 0) out.push('')
    else out[out.length - 1] += m
  }
  return out.map((x) => x.trim())
}

const checksOf = (ddl: string): string[] =>
  [...ddl.matchAll(/\bCHECK\s*\(/gi)].map((m) => {
    let i = m.index + m[0].length
    for (let depth = 1; depth > 0 && i < ddl.length; i++) depth += ddl[i] === '(' ? 1 : ddl[i] === ')' ? -1 : 0
    return ddl.slice(m.index + m[0].length, i - 1).replace(/\s+/g, ' ').trim()
  })

export function checkInsert(sql: string, params: unknown[], badChecks: unknown[][] = []): { constant: string[] } {
  const m = /\bINTO\s+(\w+)\s*\(([^)]*)\)\s*VALUES\s*\(((?:'[^']*'|\((?:'[^']*'|[^()'])*\)|[^()'])*)\)/i.exec(sql)
  assert(m, `ayrıştırılamayan INSERT: ${sql}`)
  const [, table, cols, values] = m as unknown as [string, string, string, string]
  const bound = new Map<string, number[]>()
  let next = 0
  split(values).forEach((v, i) => {
    const n = v.replace(/'[^']*'/g, '').split('?').length - 1
    bound.set(split(cols)[i]!, Array.from({ length: n }, () => next++))
  })
  assert.equal(params.length, next, 'parametre sayısı VALUES ile uyuşmuyor')

  const t = tempDb()
  try {
    const { db } = t
    db.pragma('foreign_keys = OFF')
    const st = db.prepare(sql)
    const rows = (): number => (db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c
    const constant: string[] = []

    for (const c of db.pragma(`table_info(${table})`) as Array<{ name: string; notnull: number }>) {
      if (!c.notnull) continue
      const at = bound.get(c.name) ?? []
      if (at.length === 0) constant.push(`${table}.${c.name} NOT NULL`)
      else assert.throws(() => st.run(...params.map((p, i) => (at.includes(i) ? null : p))), { code: 'SQLITE_CONSTRAINT_NOTNULL' }, `${table}.${c.name}: NULL hata vermedi`)
    }

    const ddl = (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) as { sql: string }).sql
    let producible = 0
    for (const expr of checksOf(ddl)) {
      const words = expr.replace(/'[^']*'/g, '').match(/\w+/g) ?? []
      if (words.some((w) => bound.get(w)?.length)) producible++
      else constant.push(`${table} CHECK (${expr})`)
    }
    const hit = new Set<string>()
    for (const bad of badChecks) {
      assert.throws(
        () => st.run(...bad),
        (e: { code?: string; message: string }) => e.code === 'SQLITE_CONSTRAINT_CHECK' && hit.add(e.message).size > 0,
        `${table}: CHECK ihlali hata vermedi (${JSON.stringify(bad)})`,
      )
    }
    assert(hit.size >= producible, `${table}: ${producible} CHECK parametreyle bozulabilir, ${hit.size} tanesi denendi`)

    const before = rows()
    st.run(...params)
    assert.equal(rows(), before + 1, `${table}: ilk ekleme satır eklemedi`)
    st.run(...params)
    assert.equal(rows(), before + 1, `${table}: ikinci ekleme satır sayısını artırdı`)
    return { constant }
  } finally {
    t.cleanup()
  }
}

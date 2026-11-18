// Migration linteri (spec-0001 §14.1, KC-4). Korunan tablolar yeniden yaratılamaz: `DROP TABLE`, `ALTER … RENAME`,
// yeniden yaratma (`__new_…`, `…_old` desenleri) reddedilir; yalnız NULL'lanabilir ya da varsayılanlı `ADD COLUMN` serbesttir.
// Tetikleyiciler migration'da değil `triggers.sql`'de tanımlanır (sarmalayıcı her migration'da hepsini düşürüp yeniden yaratır).

export const PROTECTED_TABLES = ['audit_event', 'spec_version', 'gate_result', 'signature', 'question_answer'] as const

export interface MigrationFile {
  name: string
  sql: string
}

export interface LintViolation {
  file: string
  statement: string
  rule: string
  message: string
}

function stripComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ')
}

/** İfadeleri `;` ile böler (dize sabitleri içindeki `;` korunur). */
function splitStatements(sql: string): string[] {
  const out: string[] = []
  let cur = ''
  let quote: string | null = null
  for (const ch of sql) {
    if (quote) {
      cur += ch
      if (ch === quote) quote = null
    } else if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      cur += ch
    } else if (ch === ';') {
      if (cur.trim()) out.push(cur.trim())
      cur = ''
    } else cur += ch
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

const norm = (s: string): string => s.replace(/["`[\]]/g, '').replace(/\s+/g, ' ').trim().toLowerCase()
const NAME = String.raw`([\w.]+)`

export function lintMigrations(files: readonly MigrationFile[], protectedTables: readonly string[] = PROTECTED_TABLES): LintViolation[] {
  const violations: LintViolation[] = []
  const created = new Set<string>()
  const isProtected = (n: string): boolean => protectedTables.some((p) => n === p)
  const touchesProtected = (n: string): boolean => protectedTables.some((p) => n.includes(p))

  for (const file of files) {
    for (const raw of splitStatements(stripComments(file.sql))) {
      const s = norm(raw)
      const v = (rule: string, message: string): number => violations.push({ file: file.name, statement: s.slice(0, 120), rule, message })

      if (/^create (temp |temporary )?trigger\b/.test(s)) {
        v('trigger-in-migration', 'CREATE TRIGGER yalnız triggers.sql içinde (tetikleyici kaybını önler)')
        continue
      }
      let m = new RegExp(`^drop table (?:if exists )?${NAME}`).exec(s)
      if (m) {
        if (touchesProtected(m[1]!)) v('protected-drop', `${m[1]} tablosu silinemez (§14.1)`)
        continue
      }
      m = new RegExp(`^create (?:temp |temporary )?table (?:if not exists )?${NAME}`).exec(s)
      if (m) {
        const name = m[1]!
        if (touchesProtected(name)) {
          if (isProtected(name) && !created.has(name)) created.add(name)
          else v('protected-recreate', `${name}: korunan tablo yeniden yaratılamaz ya da kopya tablo açılamaz (§14.1)`)
        }
        continue
      }
      m = new RegExp(`^alter table ${NAME} rename (?:to ${NAME}|column\\b|\\w+)`).exec(s)
      if (m) {
        const target = new RegExp(`^alter table ${NAME} rename to ${NAME}`).exec(s)?.[2]
        if (touchesProtected(m[1]!) || (target !== undefined && touchesProtected(target))) {
          v('protected-rename', `${m[1]}: RENAME yasak (§14.1)`)
        }
        continue
      }
      m = new RegExp(`^alter table ${NAME} drop column`).exec(s)
      if (m) {
        if (touchesProtected(m[1]!)) v('protected-drop-column', `${m[1]}: sütun silinemez`)
        continue
      }
      m = new RegExp(`^alter table ${NAME} add (?:column )?(.*)$`).exec(s)
      if (m) {
        if (touchesProtected(m[1]!)) {
          const def = m[2]!
          if (/\bnot null\b/.test(def) && !/\bdefault\b/.test(def)) v('protected-add-notnull', `${m[1]}: ADD COLUMN NULL'lanabilir ya da varsayılanlı olmalı`)
          if (/\b(primary key|unique|references)\b/.test(def)) v('protected-add-constraint', `${m[1]}: ADD COLUMN kısıt taşıyamaz`)
        }
        continue
      }
      m = new RegExp(`^(?:insert (?:or \\w+ )?into|update(?: or \\w+)?|delete from|replace into) ${NAME}`).exec(s)
      if (m && touchesProtected(m[1]!)) v('protected-dml', `${m[1]}: migration veri yazamaz`)
    }
  }
  return violations
}

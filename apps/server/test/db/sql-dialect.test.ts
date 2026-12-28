// Spec 0030 Ek B: `src` içinde motora özgü SQL biçimi kalmaz. Kalanlar paket başına `sql-dialect/<paket>.json` dosyasında
// sayıyla durur; gerçek sayı dosyadakinden FARKLIYSA kırılır (dosya yoksa paketin bekleyeni 0).
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { sourceTexts } from './conflict-forms/kit.js'

const SRC = fileURLToPath(new URL('../../src', import.meta.url))
const TRIGGERS = readFileSync(new URL('../../migrations/triggers.sql', import.meta.url), 'utf8')
const PENDING = new URL('./sql-dialect/', import.meta.url)

/** Muaf yerler (Ek B). Liste büyümez. */
const EXEMPT = ['db/', 'backup/', 'jobs/handlers.ts', 'audit/verify.ts']
/** Yalnız bu dosyada, yalnız `search_fts` geçen metinler muaftır. */
const FTS_FILE = 'search/service.ts'

/** Paket sahipliği (Ek A). F1-T1 dosyalarının bekleyeni yoktur. */
const OWNERS: Record<string, RegExp> = {
  T1: /^(core\/|idempotency\.ts$|events\/service\.ts$|audit\/(service|ready)\.ts$|notifications\/)/,
  T2: /^(work|plans|specs|approvals)\//,
  T3: /^(questions|docs|chat|misc|glossary|files|penpot|capture)\//,
  T4: /^(auth|agents|agentwork|setup)\//,
  T5: /^(git|digest|insight|summary|summaries|planning|dashboard|search|schedules|update)\//,
  T6: /^(import|transfer|cli|jobs)\/|^cli\.ts$/,
}

const TRIGGER_TABLES = new Set([...TRIGGERS.matchAll(/CREATE TRIGGER\s+search_\w+\s[\s\S]*?\bON\s+(\w+)/gi)].map((m) => m[1]!.toLowerCase()))

/** SQL dize değişmezlerinin içini boşaltır: içindeki virgül, parantez ve sözcükler sayılmaz. */
const mask = (s: string): string => s.replace(/'[^'\n]*'/g, "''")

/** `from` konumundan, parantez derinliği 0'ın altına inene dek. */
const scope = (s: string, from: number): string => {
  let depth = 0
  let i = from
  for (; i < s.length; i++) {
    if (s[i] === '(') depth++
    else if (s[i] === ')' && --depth < 0) break
  }
  return s.slice(from, i)
}
/** Parantez içlerini siler; yalnız en üst düzey kalır. */
const top = (s: string): string => {
  let out = ''
  let depth = 0
  for (const ch of s) {
    if (ch === ')') depth--
    if (depth === 0) out += ch
    if (ch === '(') depth++
  }
  return out
}
const commaParts = (s: string): string[] => {
  const out = ['']
  let depth = 0
  for (const ch of s) {
    if (ch === '(') depth++
    else if (ch === ')') depth--
    if (ch === ',' && depth === 0) out.push('')
    else out[out.length - 1] += ch
  }
  return out
}
const noCase = (s: string): string => {
  for (let prev = ''; prev !== s; ) {
    prev = s
    s = s.replace(/\bCASE\b(?:(?!\bCASE\b|\bEND\b)[\s\S])*\bEND\b/gi, 'x')
  }
  return s
}
const COMPARE = /[=<>]|\b(IS|IN|LIKE|BETWEEN|EXISTS|NOT)\b/i

const scalarMinMax = (s: string): number => [...s.matchAll(/\b(MAX|MIN)\s*\(/gi)].filter((m) => commaParts(scope(s, m.index + m[0].length)).length > 1).length

const sumOfBoolean = (s: string): number =>
  [...s.matchAll(/\bSUM\s*\(/gi)].filter((m) => {
    let arg = noCase(scope(s, m.index + m[0].length))
    for (let i = arg.search(/\(\s*SELECT\b/i); i >= 0; i = arg.search(/\(\s*SELECT\b/i)) arg = arg.slice(0, i) + arg.slice(i + scope(arg, i + 1).length + 2)
    return COMPARE.test(arg)
  }).length

const isBoolean = (item: string): boolean => {
  let e = noCase(item).replace(/\s+AS\s+["\w§]+\s*$/i, '').trim()
  while (e.startsWith('(') && e.endsWith(')') && scope(e, 1).length === e.length - 2 && !/^\(\s*SELECT\b/i.test(e)) e = e.slice(1, -1).trim()
  return /^(NOT|EXISTS)\b/i.test(e) || COMPARE.test(top(e))
}

/** Sonuç sütunu yapılan mantıksal ifade: SELECT listeleri ve SELECT'siz sütun parçaları. */
const booleanColumn = (s: string): number => {
  const items: string[] = []
  for (const m of s.matchAll(/\bSELECT\b(\s+DISTINCT\b)?/gi)) {
    if (!m[0].startsWith('SELECT') && !/\bFROM\b/i.test(s)) continue
    let list = scope(s, m.index + m[0].length)
    const end = [...list.matchAll(/(?<!\bDISTINCT\s)\b(FROM|WHERE|UNION|GROUP\s+BY|ORDER\s+BY|LIMIT)\b/gi)].find((k) => top(list.slice(0, k.index + 1)).endsWith(list[k.index]!) && scope(list, k.index).length === list.length - k.index)
    if (end) list = list.slice(0, end.index)
    items.push(...commaParts(list))
  }
  if (!/\b(SELECT|FROM|JOIN|UPDATE|INSERT|DELETE|WHERE)\b/i.test(top(s))) items.push(...commaParts(s).filter((p) => /\sAS\s+["\w§]+\s*$/.test(p)))
  return items.filter(isBoolean).length
}

const KEYWORDS = new Set('case when then else end null and or not is in like between exists select from where true false collate nocase distinct cast as integer text real'.split(' '))

/** `DO UPDATE SET` sağında (ve WHERE'inde) tablo adı olmayan sütun. */
const bareInUpsert = (s: string): number =>
  [...s.matchAll(/\bDO\s+UPDATE\s+SET\b/gi)]
    .flatMap((m) => {
      const [sets = '', where = ''] = s.slice(m.index + m[0].length).split(/\bRETURNING\b/i)[0]!.split(/\bWHERE\b/i)
      return [...commaParts(sets).map((p) => p.slice(p.indexOf('=') + 1)), where]
    })
    .flatMap((expr) => [...expr.matchAll(/(?<![\w.@:$§])[a-z_]\w*(?!\s*[(.\w])/gi)])
    .filter((m) => !KEYWORDS.has(m[0].toLowerCase())).length

const upsertOnSearchTable = (s: string): number =>
  [...s.matchAll(/\bDO\s+UPDATE\b/gi)].filter((m) => {
    const table = [...s.slice(0, m.index).matchAll(/\bINTO\s+["`]?([\w§]+)/gi)].at(-1)?.[1]?.toLowerCase()
    return table === undefined || table.includes('§') || TRIGGER_TABLES.has(table)
  }).length

const count =
  (...res: RegExp[]) =>
  (s: string): number =>
    res.reduce((n, re) => n + [...s.matchAll(new RegExp(re, `g${re.flags}`))].length, 0)

const bareLike = (s: string): number =>
  [...s.matchAll(/\bLIKE\b|\blike(?=\s+[?@:'])/g)].filter((m) => {
    const left = s.slice(0, m.index).replace(/\s*(\bNOT)?\s*$/i, '')
    const lowered = [...left.matchAll(/\blower\s*\(/gi)].some((l) => {
      const open = l.index + l[0].length
      return open + scope(left, open).length + 1 === left.length
    })
    return !(lowered && /^\s*lower\s*\(/i.test(s.slice(m.index + 4)))
  }).length

// Markdown ve ileti metinleri SQL sayılmasın: ters tırnak yalnız SQL sözcüklü ya da `ad` = parçalarında aranır.
const backtickName = (s: string): number => (/^`[\w§]+`\s*=|\b(SELECT|INSERT|UPDATE|DELETE|FROM|WHERE|SET|JOIN|VALUES|ORDER BY)\b/.test(s) ? count(/`[A-Za-z_§]\w*`/)(s) : 0)
/** Küçük harfli `as`, yalnız sorgu metninde (mermaid `participant K as Kullanıcı` değil). */
const camelAlias = (s: string): number => {
  const query = /\bSELECT\b/i.test(s) && /\bFROM\b/i.test(s)
  return [...s.matchAll(/\b([Aa][Ss])\s+(?=\w*[a-z])(?=\w*[A-Z])[A-Za-z_]\w*/g)].filter((m) => query || m[1] === 'AS').length
}

/** Biçim → bir metindeki bulgu sayısı. B19 ve B20 taranmaz. */
const FORMS: Record<string, (s: string) => number> = {
  B1: count(/\bINSERT\s+OR\s+(IGNORE|REPLACE)\b/i, /\bREPLACE\s+INTO\b/i),
  B2: count(/\blastInsertRowid\b/),
  B3: count(/\browid\b/i),
  B4: (s) => scalarMinMax(mask(s)),
  B5: (s) => bareInUpsert(mask(s)),
  B6: count(/\bCOLLATE\s+NOCASE\b/i),
  B7: bareLike,
  B8: count(/\bprintf\s*\(/i),
  B9: count(/\bIS\s+(NOT\s+)?(\?|[@:][a-z_]\w*)/i),
  B10: (s) => sumOfBoolean(mask(s)),
  B11: (s) => booleanColumn(mask(s)),
  B12: camelAlias,
  B13: count(/\binstr\s*\(/i),
  B14: count(/(?<![\w'])x'[0-9a-f]*'/i),
  B15: (s) => (/\bSELECT\s+DISTINCT\b/i.test(s) && /\bORDER\s+BY\b/i.test(s) ? 1 : 0),
  B16: backtickName,
  B17: count(/\b(json_each|json_extract|strftime|datetime)\s*\(/i),
  B18: count(/SQLITE_/, /UNIQUE constraint/, /FOREIGN KEY/),
  B21: count(/(\?\d*|[@:][a-z_]\w*)\s+IS\s+(NOT\s+)?NULL\b/i, /\bSELECT\s+\?/i, /\bCOALESCE\s*\(\s*(\?|@\w+)(\s*,\s*(\?|@\w+))+\s*\)/i),
  TRG: upsertOnSearchTable,
}

type Found = Record<string, Record<string, number>>

const scan = (file: string, code: string): Record<string, number> => {
  const out: Record<string, number> = {}
  if (EXEMPT.some((e) => (e.endsWith('/') ? file.startsWith(e) : file === e))) return out
  for (const text of sourceTexts(code)) {
    if (file === FTS_FILE && text.includes('search_fts')) continue
    for (const [form, find] of Object.entries(FORMS)) {
      const n = find(text)
      if (n) out[form] = (out[form] ?? 0) + n
    }
  }
  return out
}

const found: Found = {}
for (const entry of readdirSync(SRC, { recursive: true, encoding: 'utf8' }).sort()) {
  if (!entry.endsWith('.ts')) continue
  const file = relative(SRC, join(SRC, entry)).split(sep).join('/')
  const hits = scan(file, readFileSync(join(SRC, entry), 'utf8'))
  if (Object.keys(hits).length) found[file] = hits
}

const pendingOf = (pkg: string): Found => {
  const url = new URL(`${pkg}.json`, PENDING)
  return existsSync(url) ? (JSON.parse(readFileSync(url, 'utf8')) as Found) : {}
}

describe('ortak SQL taraması', () => {
  it.each(Object.keys(OWNERS))('%s: bulgu sayısı bekleyenler dosyasıyla aynı', (pkg) => {
    const actual = Object.fromEntries(Object.entries(found).filter(([f]) => OWNERS[pkg]!.test(f)))
    expect(actual).toEqual(pendingOf(pkg))
  })

  it('hiçbir pakete ait olmayan dosyada bulgu yok', () => {
    expect(Object.fromEntries(Object.entries(found).filter(([f]) => !Object.values(OWNERS).some((re) => re.test(f))))).toEqual({})
  })

  it('muaf liste Ek B ile aynı', () => {
    expect([...EXEMPT, `${FTS_FILE}: search_fts`]).toEqual(['db/', 'backup/', 'jobs/handlers.ts', 'audit/verify.ts', 'search/service.ts: search_fts'])
    expect(scan(FTS_FILE, "q('SELECT rowid FROM search_fts'); q('SELECT rowid FROM t')")).toEqual({ B3: 1 })
    expect(scan('db/x.ts', "q('SELECT rowid FROM t')")).toEqual({})
  })

  it('tetikleyicili tablolar triggers.sql dosyasından okunur', () => {
    expect([...TRIGGER_TABLES].sort()).toEqual(['chat_message', 'decision', 'diagram', 'diagram_pin', 'diagram_version', 'document', 'document_version', 'issue', 'question', 'spec_version'])
  })
})

/** Ekilmiş örnekler: `code` TypeScript kaynağıdır. */
const planted = (sql: string): string => `q(${JSON.stringify(sql)})`

describe('tarama ekilmiş kötü örneği yakalar', () => {
  it.each([
    ['B1', planted('INSERT OR IGNORE INTO t (a) VALUES (?)')],
    ['B1', planted('insert or replace into t (a) VALUES (?)')],
    ['B1', planted('REPLACE INTO t (a) VALUES (?)')],
    ['B2', 'const n = info.lastInsertRowid'],
    ['B3', planted('SELECT * FROM t ORDER BY t.rowid')],
    ['B4', planted('UPDATE t SET n = MAX(n, ?)')],
    ['B4', planted('SELECT MAX(MAX(a), COALESCE(MAX(b), \'\')) AS m FROM t')],
    ['B4', planted('select min(\n  coalesce(a, 0),\n  b\n) from t')],
    ['B5', planted('INSERT INTO t (a) VALUES (?) ON CONFLICT (a) DO UPDATE SET version = version + 1')],
    ['B6', planted('SELECT * FROM t ORDER BY name COLLATE NOCASE')],
    ['B7', planted('SELECT * FROM t WHERE title LIKE ?')],
    ['B7', planted('SELECT * FROM t WHERE lower(title) LIKE ?')],
    ['B7', 'const w = `${column} LIKE ? ESCAPE \'\\\\\'`'],
    ['B8', planted("SELECT printf('%04d', n) FROM t")],
    ['B9', planted('SELECT * FROM t WHERE a IS ?')],
    ['B9', planted('SELECT * FROM t WHERE a IS NOT @a')],
    ['B10', planted('SELECT SUM(a = b) AS s FROM t')],
    ['B10', planted('SELECT COALESCE(sum(\n  CAST(\n    status <> \'done\' AS INTEGER\n  )\n), 0) FROM t')],
    ['B11', planted("SELECT status = 'done' AS dn FROM t")],
    ['B11', planted('SELECT id, x IS NOT NULL AS h FROM t')],
    ['B11', planted('SELECT EXISTS (SELECT 1 FROM u) AS s')],
    ['B11', planted('SELECT NOT (a = 1) AS e FROM t')],
    ['B11', planted("select a,\n  (select b from u\n    where u.id = t.id)\n  = 'y' as ok\nfrom t")],
    ['B11', planted('EXISTS (SELECT 1 FROM u WHERE u.id = t.id) AS s')],
    ['B12', planted('SELECT project_id AS projectId FROM t')],
    ['B13', planted("SELECT * FROM t WHERE instr(a, 'x') > 0")],
    ['B14', planted("INSERT INTO t (k) VALUES (x'')")],
    ['B15', planted('SELECT DISTINCT sha FROM t ORDER BY authored_at DESC')],
    ['B16', 'const set = `\\`${column}\\` = ?`'],
    ['B17', planted('SELECT value FROM json_each(?)')],
    ['B17', planted("SELECT datetime('now')")],
    ['B18', "if (e.code === 'SQLITE_CONSTRAINT') x()"],
    ['B18', 'const u = /UNIQUE constraint failed/.test(msg)'],
    ['B18', 'const f = /FOREIGN KEY/.test(msg)'],
    ['B21', planted('SELECT * FROM t WHERE ? IS NULL OR a = 1')],
    ['B21', planted('SELECT * FROM t WHERE @p IS NOT NULL')],
    ['B21', planted('SELECT ?')],
    ['B21', planted('UPDATE t SET a = COALESCE(?, ?)')],
    ['TRG', planted('INSERT INTO issue (id) VALUES (?) ON CONFLICT (id) DO UPDATE SET a = excluded.a')],
    ['TRG', 'q(`INSERT INTO ${table} (id) VALUES (?) ON CONFLICT (id) DO UPDATE SET a = excluded.a`)'],
  ])('%s: %s', (form, code) => {
    expect(scan('work/x.ts', code)[form]).toBeGreaterThan(0)
  })

  it('iç içe skaler MAX iki kez sayılır', () => {
    expect(scan('work/x.ts', planted('SELECT MAX(MAX(a, b), c) FROM t')).B4).toBe(2)
  })

  it('izinli biçimler bulgu sayılmaz', () => {
    const ok = [
      planted('SELECT MAX(COALESCE(a, 0)) AS m, COALESCE(MIN(b), 0) FROM t'),
      planted('SELECT SUM(CASE WHEN a = b THEN 1 ELSE 0 END) AS s FROM t WHERE a = ?'),
      planted("SELECT CASE WHEN x = 'y' THEN 1 ELSE 0 END AS \"dnFlag\", (SELECT COUNT(*) FROM u WHERE u.id = t.id) AS n FROM t WHERE a IS NOT DISTINCT FROM ?"),
      planted('INSERT INTO t (a, n) VALUES (?, ?) ON CONFLICT (a) DO UPDATE SET n = CASE WHEN excluded.n > t.n THEN excluded.n ELSE t.n END, at = excluded.at'),
      planted("SELECT * FROM t WHERE lower(COALESCE(title, '')) LIKE lower(?) ESCAPE '\\'"),
      "// INSERT OR IGNORE: yorum sayılmaz\nq('SELECT 1')",
      planted('participant K as Kullanıcı'),
      planted('Cihaz kaybı için `recover` kullanın.'),
    ]
    for (const code of ok) expect(scan('work/x.ts', code)).toEqual({})
  })
})

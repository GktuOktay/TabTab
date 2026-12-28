import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { asSystem } from '../helpers.js'
import { tempDb } from './testdb.js'

// Bağlantı kuralları (spec-0031 T6a, Ek H): async görünüm adları yoktur; senkron `.prepare(` ve çıplak `BEGIN` yalnız aşağıdaki yerlerdedir.

const root = fileURLToPath(new URL('../../', import.meta.url))
const SELF = 'test/db/connections.test.ts'
const files = (dir: string): string[] => readdirSync(root + dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts')).map((f) => `${dir}/${f}`)

const parse = (file: string, text: string): ts.SourceFile => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
const printer = ts.createPrinter({ removeComments: true })

/** Yorum dışı metinde geçen yasak ad. */
const banned = (file: string, text: string): string[] => printer.printFile(parse(file, text)).match(/\basyncOf\b|\basAsync\b|\bAsync</g) ?? []

/** Senkron `.prepare(` çağrıları (`this.prepare` sınıfın kendi yöntemidir) ve çıplak `BEGIN` metinleri, çevreleyen adlı işlevle. */
function syncSites(file: string, text: string): string[] {
  const out = new Set<string>()
  const visit = (node: ts.Node, fn: string): void => {
    if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && node.name) fn = node.name.getText()
    const prepare = ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'prepare' && node.expression.expression.kind !== ts.SyntaxKind.ThisKeyword
    const begin = ts.isStringLiteralLike(node) && /^\s*BEGIN(\s+(DEFERRED|IMMEDIATE|EXCLUSIVE))?\s*;?\s*$/i.test(node.text)
    if (prepare || begin) out.add(`${file}#${fn}`)
    ts.forEachChild(node, (child) => visit(child, fn))
  }
  visit(parse(file, text), '')
  return [...out]
}

/** Bütünü senkron kalan dosyalar: bağlantı, migration, sürücü, doğrulama, worker işleri, yedek görüntüsü. */
const WHOLE = new Set([
  'src/db/async.ts',
  'src/db/connection.ts',
  'src/db/migrate.ts',
  'src/db/migration-lint.ts',
  'src/db/ready.ts',
  'src/db/schema.ts',
  'src/audit/ready.ts',
  'src/audit/verify.ts',
  'src/jobs/handlers.ts',
  'src/backup/archive.ts',
  'src/backup/loss.ts',
  'src/backup/service.ts',
])

/** Yalnız adı geçen işlevleri senkron kalan dosyalar. */
const PARTIAL = [
  'src/backup/access.ts#readOldAccess',
  'src/backup/restore.ts#lockAside',
  'src/backup/restore.ts#lockLive',
  'src/backup/restore.ts#snapshotLocked',
]

/** `openDatabase` ve `migrate` senkron kalır (Ek G): onları çağıran dosyalar. */
const OPENERS = [
  'src/backup/archive.ts',
  'src/backup/restore.ts',
  'src/cli.ts',
  'src/cli/b3.ts',
  'src/cli/transfer.ts',
  'src/db/async.ts',
  'src/db/ready.ts',
  'src/jobs/handlers.ts',
  'src/main.ts',
]
const MIGRATORS = ['src/backup/restore.ts', 'src/cli.ts', 'src/cli/b3.ts', 'src/cli/transfer.ts', 'src/main.ts']

/** `name(...)` çağrısı olan mı (yöntem çağrısı `ports.migrate` sayılmaz). */
function calls(file: string, text: string, name: string): boolean {
  const visit = (node: ts.Node): true | undefined =>
    (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === name) || ts.forEachChild(node, visit) ? true : undefined
  return visit(parse(file, text)) ?? false
}

const read = (f: string): string => readFileSync(root + f, 'utf8')

describe('tek async örnek', () => {
  it('src ve test içinde async görünüm adı yoktur', () => {
    const hits = [...files('src'), ...files('test')].filter((f) => f !== SELF).flatMap((f) => banned(f, read(f)).map((name) => `${f}: ${name}`))
    expect(hits).toEqual([])
  })

  it('senkron komut ve çıplak BEGIN yalnız listedeki yerlerdedir', () => {
    const sites = files('src').filter((f) => !WHOLE.has(f)).flatMap((f) => syncSites(f, read(f)))
    const allowed = (site: string): boolean => PARTIAL.some((p) => (p.includes('#') ? site === p : site.startsWith(`${p}#`)))
    expect(sites.filter((s) => !allowed(s))).toEqual([])
    expect(PARTIAL.filter((p) => !sites.some((s) => s === p || s.startsWith(`${p}#`)))).toEqual([])
  })

  it('openDatabase ve migrate yalnız listedeki dosyalardan çağrılır', () => {
    const callers = (name: string): string[] => files('src').filter((f) => calls(f, read(f), name)).sort()
    expect(callers('openDatabase')).toEqual(OPENERS)
    expect(callers('migrate')).toEqual(MIGRATORS)
    expect(calls('a.ts', 'function f() { openDatabase(p) }', 'openDatabase')).toBe(true)
    expect(calls('a.ts', "// migrate(db)\nports.migrate(x); const s = 'migrate(db)'", 'migrate')).toBe(false)
  })

  it('okuma bağlantısından yazılamaz', async () => {
    const { adb, db, cleanup } = tempDb({ migrated: false })
    db.exec('CREATE TABLE t (a INTEGER)')
    const insert = 'INSERT INTO t VALUES (1) RETURNING a'
    await expect(asSystem(() => adb.get(insert))).rejects.toMatchObject({ code: 'write_outside_tx' })
    await expect(asSystem(() => adb.readTx(() => adb.run(insert)))).rejects.toMatchObject({ code: 'write_outside_tx' })
    expect(db.prepare('SELECT COUNT(*) c FROM t').get()).toEqual({ c: 0 })
    cleanup()
  })

  it('tarama her yasak türü yakalar, yorumları saymaz', () => {
    expect(banned('a.ts', 'const a = asyncOf(db)')).toEqual(['asyncOf'])
    expect(banned('a.ts', 'const a = asAsync(repo)')).toEqual(['asAsync'])
    expect(banned('a.ts', 'let a: Async<Repo>')).toEqual(['Async<'])
    expect(banned('a.ts', '// asyncOf asAsync Async<\nconst a = 1 /* asyncOf */')).toEqual([])
    expect(syncSites('a.ts', "function f() { db.prepare('SELECT 1') }")).toEqual(['a.ts#f'])
    expect(syncSites('a.ts', "function g() { db.exec('BEGIN IMMEDIATE') }")).toEqual(['a.ts#g'])
    expect(syncSites('a.ts', "// db.prepare('x')\nconst t = 'CREATE TRIGGER x BEGIN SELECT 1; END'")).toEqual([])
  })
})

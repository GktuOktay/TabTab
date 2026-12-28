import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { hashPassword } from '../../src/auth/password.js'
import { asSystem } from '../helpers.js'
import { tempDb } from './testdb.js'

// İşlem içinde dış çağrı yasağı (spec-0031 AC-11, Ek F): ağ, dış süreç, scrypt ve worker çağıran HER işlev `assertOutsideTx` çağırır ya da aşağıda gerekçesiyle yazılıdır.

const root = fileURLToPath(new URL('../../', import.meta.url))
const EXTERNAL = ['fetch', 'execFile', 'execFileSync', 'spawn', 'scrypt', 'sendMail']

/** `dosya#işlev çağrı`, her muaf çağrı için bir satır: fazlası da eksiği de kırmızıdır. */
const EXEMPT: Array<{ site: string; why: string }> = [
  { site: 'src/services.ts#createServices fetch', why: 'PenpotService’e verilen varsayılan fetch; onu çağıran PenpotClient yöntemleri denetler' },
]

/** Adlı işlev: bildirim, yöntem, kurucu ya da adı olan değişkene/özelliğe atanan ok işlevi. Adsız geri çağrılar çevreleyene sayılır. */
function unitName(node: ts.Node): string | null {
  if (ts.isConstructorDeclaration(node)) return 'constructor'
  if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isAccessor(node)) && node.name) return node.name.getText()
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
    const p = node.parent
    if ((ts.isVariableDeclaration(p) || ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p)) && p.initializer === node) return p.name.getText()
  }
  return null
}

const calleeName = (e: ts.Expression): string => (ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : '')

/** `assertOutsideTx` çağırmayan işlevlerdeki dış çağrılar. Başka adla tutulan fetch ve `promisify(execFile)` de sayılır. */
function unguarded(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const names = new Set(EXTERNAL)
  const guarded = new Set<ts.Node>()
  const calls: Array<{ unit: ts.Node; fn: string; name: string }> = []
  const promisified = (e: ts.Expression): string =>
    ts.isCallExpression(e) && calleeName(e.expression) === 'promisify' && e.arguments[0] && names.has(calleeName(e.arguments[0])) ? calleeName(e.arguments[0]) : ''
  const each = (node: ts.Node, visit: (n: ts.Node) => void): void => {
    visit(node)
    ts.forEachChild(node, (child) => each(child, visit))
  }
  // Önce takma adlar: `typeof fetch` / `FetchFn` türlü ya da fetch'e, promisify(...)'a bağlanan adlar. Kendisi denetleyen sarmalayıcı takma ad sayılmaz.
  each(source, (n) => {
    if (ts.isImportSpecifier(n) && n.propertyName && names.has(n.propertyName.getText())) names.add(n.name.text)
    if (!(ts.isVariableDeclaration(n) || ts.isParameter(n) || ts.isPropertyDeclaration(n))) return
    const init = n.initializer
    if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) && init.getText().includes('assertOutsideTx(')) return
    const typed = /\bFetchFn\b|\btypeof fetch\b/.test(n.type?.getText() ?? '')
    const bound = init !== undefined && (/(^|\?\?\s*)fetch$/.test(init.getText()) || promisified(init) !== '')
    if (typed || bound) names.add(n.name.getText())
  })
  const walk = (node: ts.Node, unit: ts.Node, fn: string): void => {
    const own = unitName(node)
    if (own !== null) [unit, fn] = [node, own]
    if (ts.isCallExpression(node)) {
      const name = calleeName(node.expression)
      if (name === 'assertOutsideTx') guarded.add(unit)
      else if (names.has(name)) calls.push({ unit, fn, name })
      else if (promisified(node.expression)) calls.push({ unit, fn, name: promisified(node.expression) })
    }
    if (ts.isNewExpression(node) && calleeName(node.expression) === 'Worker') calls.push({ unit, fn, name: 'Worker' })
    ts.forEachChild(node, (child) => walk(child, unit, fn))
  }
  walk(source, source, '')
  return calls.filter((c) => !guarded.has(c.unit)).map((c) => `${file}#${c.fn} ${c.name}`)
}

const files = readdirSync(`${root}src`, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts')).map((f) => `src/${f}`)

describe('işlem içinde dış çağrı yapılmaz', () => {
  it('her dış çağrı yapan işlev assertOutsideTx çağırır; muafiyet listesi birebirdir', () => {
    const found = files.flatMap((f) => unguarded(f, readFileSync(root + f, 'utf8')))
    expect(found.sort()).toEqual(EXEMPT.map((e) => e.site).sort())
  })

  it('tarama korunmayan örnekleri yakalar, yorum ve metni saymaz', () => {
    const scan = (text: string): string[] => unguarded('a.ts', text)
    expect(scan('function f() { fetch("x") }')).toEqual(['a.ts#f fetch'])
    expect(scan('class C { m() { this.t.sendMail(1); execFileSync("a"); spawn("a"); scrypt(1); new Worker("w") } }')).toEqual(
      ['sendMail', 'execFileSync', 'spawn', 'scrypt', 'Worker'].map((n) => `a.ts#m ${n}`),
    )
    expect(scan('function f() { assertOutsideTx("a") }\nfunction g() { fetch("x") }')).toEqual(['a.ts#g fetch'])
    expect(scan('const d = () => new Promise(() => { execFile("a") })')).toEqual(['a.ts#d execFile'])
    expect(scan('class C { constructor(private readonly get: FetchFn) {} m() { return this.get("u") } }')).toEqual(['a.ts#m get'])
    expect(scan('function f(o) { const raw = o.fetchFn ?? fetch; return raw("u") }')).toEqual(['a.ts#f raw'])
    expect(scan('async function f() { await promisify(execFile)("a") }')).toEqual(['a.ts#f execFile'])
    expect(scan('const run = promisify(execFile); function f() { run("a") }')).toEqual(['a.ts#f run'])
    expect(scan('function f() { assertOutsideTx("a"); return new Promise(() => fetch("x")) }')).toEqual([])
    expect(scan('// fetch("x")\nconst s = "fetch(1)"\ninterface T { sendMail(): void }')).toEqual([])
  })

  it('denetlenen çağrı işlem içinde external_in_tx ile reddedilir, işlem 0 satır bırakır', async () => {
    const { adb, db, cleanup } = tempDb({ migrated: false })
    db.exec('CREATE TABLE t (a INTEGER)')
    await expect(
      asSystem(() =>
        adb.tx(async () => {
          await adb.run('INSERT INTO t VALUES (1)')
          await hashPassword('x')
        }),
      ),
    ).rejects.toMatchObject({ code: 'external_in_tx' })
    expect(db.prepare('SELECT COUNT(*) c FROM t').get()).toEqual({ c: 0 })
    cleanup()
  })
})

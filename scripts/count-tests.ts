/**
 * Test sayacı (spec-0001 §17.1, KA-29; spec-0030 REQ-7, Ek E). Saklanan sayı yok: taban dalın test dosyaları da burada sayılır.
 *   node scripts/count-tests.ts                       güncel sayımı yazdırır
 *   node scripts/count-tests.ts --check --base <ref>  çalışma ağacını `git merge-base <ref> HEAD` ile karşılaştırır
 * Dosya başına `tests`, `rows`, `expects` düşemez, `skips` artamaz. Yalnız scripts/test-tabani.json `changed` listesindeki
 * YENİ kayıt ({ path, tests, rows, expects, skips, reason }), yazdığı sayı kadar farka izin verir.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'

const LIST = 'scripts/test-tabani.json'
const TEST_RE = /\.test\.(ts|tsx)$/
const KINDS = ['tests', 'rows', 'expects', 'skips'] as const
const SKIPS = new Set(['skip', 'only', 'todo', 'skipIf', 'runIf', 'fails'])
const MODIFIERS = new Set([...SKIPS, 'each', 'for', 'concurrent', 'sequential'])

type Counts = Record<(typeof KINDS)[number], number>
type Change = Partial<Counts> & { path: string; reason: string }

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

/** `it.skipIf(x)('ad', f)` gibi bir ifadenin kök adı ve ekleri. */
function chain(node: ts.Expression): { root: string; names: string[] } {
  const names: string[] = []
  for (;;) {
    if (ts.isPropertyAccessExpression(node)) {
      names.push(node.name.text)
      node = node.expression
    } else if (ts.isCallExpression(node)) node = node.expression
    else if (ts.isTaggedTemplateExpression(node)) node = node.tag
    else return { root: ts.isIdentifier(node) ? node.text : '', names }
  }
}

function unwrap(node: ts.Expression): ts.Expression {
  while (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)) node = node.expression
  return node
}

/** Aynı dosyada, kullanım yerinden görülen `const <ad> = ...` değeri. */
function lookup(name: string, from: ts.Node): ts.Expression | undefined {
  for (let scope: ts.Node | undefined = from.parent; scope; scope = scope.parent) {
    if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) continue
    for (const s of scope.statements) {
      if (!ts.isVariableStatement(s) || !(s.declarationList.flags & ts.NodeFlags.Const)) continue
      const found = s.declarationList.declarations.find((d) => ts.isIdentifier(d.name) && d.name.text === name)
      if (found) return found.initializer
    }
  }
  return undefined
}

/** Tablonun ya da döngü değerinin satır sayısı; kaynaktan sayılamıyorsa undefined. */
function size(expression: ts.Expression, seen = new Set<ts.Node>()): number | undefined {
  const node = unwrap(expression)
  if (seen.has(node)) return undefined
  seen.add(node)
  if (ts.isArrayLiteralExpression(node)) return node.elements.some(ts.isSpreadElement) ? undefined : node.elements.length
  if (ts.isObjectLiteralExpression(node)) return node.properties.some(ts.isSpreadAssignment) ? undefined : node.properties.length
  if (ts.isIdentifier(node)) {
    const value = lookup(node.text, node)
    return value && size(value, seen)
  }
  if (ts.isCallExpression(node) && /^Object\.(entries|keys|values)$/.test(node.expression.getText()) && node.arguments[0]) return size(node.arguments[0], seen)
  return undefined
}

function declaresTests(node: ts.Node): boolean {
  if (ts.isCallExpression(node) && ['it', 'test', 'describe'].includes(chain(node.expression).root)) return true
  return ts.forEachChild(node, declaresTests) ?? false
}

function count(path: string, source: string, unsized: string[]): Counts {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true)
  const n: Counts = { tests: 0, rows: 0, expects: 0, skips: 0 }
  const addRows = (rows: number | undefined, at: ts.Node) => {
    n.rows += rows ?? 1
    if (rows === undefined) unsized.push(`${path}:${file.getLineAndCharacterOfPosition(at.getStart()).line + 1}`)
  }
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) && SKIPS.has(node.name.text) && ['it', 'test', 'describe'].includes(chain(node).root)) n.skips++
    if (ts.isCallExpression(node)) {
      const callee = node.expression
      const { root, names } = chain(callee)
      // `it.each(t)` ve `it.skipIf(x)` asıl çağrının çağrılanıdır; yalnız dıştaki çağrı bir testtir.
      const factory = ts.isCallExpression(node.parent) && node.parent.expression === node
      if ((root === 'it' || root === 'test') && !factory && names.every((name) => MODIFIERS.has(name))) n.tests++
      if (['it', 'test', 'describe'].includes(root) && ts.isPropertyAccessExpression(callee) && ['each', 'for'].includes(callee.name.text)) {
        addRows(node.arguments[0] && size(node.arguments[0]), node)
      }
      if (ts.isIdentifier(callee) ? callee.text === 'expect' : ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'expect') n.expects++
      if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'forEach' && node.arguments.some(declaresTests)) addRows(size(callee.expression), node)
    }
    // it.each`...`: başlık satırından sonraki her dolu satır bir satırdır.
    if (ts.isTaggedTemplateExpression(node) && ['it', 'test', 'describe'].includes(chain(node.tag).root)) {
      addRows(node.template.getText().slice(1, -1).split('\n').filter((line) => line.trim()).length - 1, node)
    }
    if (ts.isForOfStatement(node) && declaresTests(node.statement)) addRows(size(node.expression), node)
    if ((ts.isForStatement(node) || ts.isForInStatement(node) || ts.isWhileStatement(node) || ts.isDoStatement(node)) && declaresTests(node.statement)) addRows(undefined, node)
    ts.forEachChild(node, visit)
  }
  visit(file)
  return n
}

function git(args: string[], input?: string): Buffer {
  return execFileSync('git', args, { cwd: root, input, maxBuffer: 1 << 29, stdio: ['pipe', 'pipe', 'pipe'] })
}

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name.startsWith('.')) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (TEST_RE.test(name)) out.push(p)
  }
  return out
}

const workingFiles = (): [string, string][] =>
  ['apps', 'packages']
    .flatMap((dir) => walk(join(root, dir)))
    .map((p) => [relative(root, p), readFileSync(p, 'utf8')])

/** Bir commit'teki test dosyaları ve `changed` listesi; ağaç bir `ls-tree` ve tek `cat-file --batch` ile okunur. */
function commitFiles(commit: string): Map<string, string> {
  const wanted = git(['ls-tree', '-r', '-z', commit, '--', 'apps', 'packages', LIST])
    .toString()
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const tab = line.indexOf('\t')
      return { sha: line.slice(0, tab).split(' ')[2]!, path: line.slice(tab + 1) }
    })
    .filter(({ path }) => path === LIST || (TEST_RE.test(path) && !path.split('/').some((part) => part === 'node_modules' || part === 'dist' || part.startsWith('.'))))
  const out = git(['cat-file', '--batch'], wanted.map((w) => w.sha + '\n').join(''))
  const files = new Map<string, string>()
  let at = 0
  for (const { path } of wanted) {
    const end = out.indexOf(10, at)
    const length = Number(out.toString('utf8', at, end).split(' ')[2])
    files.set(path, out.toString('utf8', end + 1, end + 1 + length))
    at = end + 1 + length + 1
  }
  return files
}

function changes(json: string | undefined): Change[] {
  return json === undefined ? [] : ((JSON.parse(json) as { changed?: Change[] }).changed ?? [])
}

/** Kaydın kimliği bütün içeriğidir: alan sırası önemsiz, yazılmayan sayı 0. */
const key = (c: Change) => JSON.stringify([c.path, c.reason, ...KINDS.map((k) => c[k] ?? 0)])

function check(base: string): void {
  let commit: string
  try {
    const tip = git(['rev-parse', '--verify', '--quiet', `${base}^{commit}`]).toString().trim()
    commit = git(['merge-base', tip, 'HEAD']).toString().trim()
  } catch {
    fail(`taban bulunamadı ya da ortak commit yok: ${base}`)
  }

  const current = changes(existsSync(join(root, LIST)) ? readFileSync(join(root, LIST), 'utf8') : undefined)
  for (const c of current) {
    const numbers = KINDS.map((k) => c[k] ?? 0)
    if (typeof c.path !== 'string' || !c.path.trim() || typeof c.reason !== 'string' || !c.reason.trim() || numbers.some((v) => !Number.isInteger(v) || v < 0)) {
      fail(`geçersiz kayıt: ${JSON.stringify(c)}`)
    }
  }

  const before = commitFiles(commit)
  const old = changes(before.get(LIST))
  before.delete(LIST)
  const kept = new Set(current.map(key))
  const lost = old.filter((c) => !kept.has(key(c)))
  for (const c of lost) console.error(`eski kayıt silinmiş ya da değiştirilmiş: ${c.path}: ${c.reason}`)

  const spent = new Set(old.map(key))
  const fresh = [...new Map(current.map((c) => [key(c), c])).values()].filter((c) => !spent.has(key(c)))

  const unsized: string[] = []
  const now = new Map(workingFiles().map(([path, source]) => [path, count(path, source, unsized)]))
  const zero: Counts = { tests: 0, rows: 0, expects: 0, skips: 0 }
  let bad = lost.length
  for (const path of new Set([...before.keys(), ...now.keys()])) {
    const source = before.get(path)
    const was = source === undefined ? zero : count(path, source, [])
    const is = now.get(path) ?? zero
    for (const k of KINDS) {
      const difference = k === 'skips' ? is[k] - was[k] : was[k] - is[k]
      const allowed = fresh.filter((c) => c.path === path).reduce((a, c) => a + (c[k] ?? 0), 0)
      if (difference <= allowed) continue
      bad++
      console.error(`${k === 'skips' ? 'ARTTI' : 'AZALDI'} ${path} ${k}: ${was[k]} -> ${is[k]} (izin ${allowed})`)
    }
  }

  if (unsized.length) console.log(`sayılamayan (1 sayıldı):\n  ${unsized.sort().join('\n  ')}`)
  console.log(`toplam ${[...now.values()].reduce((a, c) => a + c.tests, 0)} test, ${now.size} dosya (ortak commit ${commit.slice(0, 7)})`)
  process.exitCode = bad ? 1 : 0
}

const root = execFileSync('git', ['rev-parse', '--show-toplevel']).toString().trim()

const args = process.argv.slice(2)
if (args.length === 0) {
  console.log(JSON.stringify(Object.fromEntries(workingFiles().sort(([a], [b]) => a.localeCompare(b)).map(([p, s]) => [p, count(p, s, [])])), null, 2))
} else {
  const [mode, flag, base] = args
  if (args.length !== 3 || mode !== '--check' || flag !== '--base' || !base || base.startsWith('-')) {
    fail('kullanım: count-tests.ts [--check --base <ref>]')
  }
  check(base)
}

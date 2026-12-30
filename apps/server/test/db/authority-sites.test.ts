import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

// Yeniden denetimi kapatan yerler sabit listededir (spec-0031 AC-7, Ek G "Yetki bildirimi"): `system` ve `public` yetkisi, `aux` yazması.
// Yeni, taşınan ya da silinen yer testi kırar.

const root = fileURLToPath(new URL('../../', import.meta.url))
const ENTRY = new Set(['runInContext', 'declareAuthority'])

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

const prop = (o: ts.ObjectLiteralExpression, name: string): ts.ObjectLiteralElementLike | undefined => o.properties.find((p) => p.name?.getText() === name)
const value = (p: ts.ObjectLiteralElementLike | undefined): string => (!p ? '' : ts.isPropertyAssignment(p) ? p.initializer.getText() : p.name!.getText())

/** `system:<ad>` ya da `public`; yetki nesnesi değilse null. `Principal` nesnesi (`kind: 'system', job`) yetki değildir. */
function authority(node: ts.Node): string | null {
  if (!ts.isObjectLiteralExpression(node)) return null
  const kind = value(prop(node, 'kind'))
  if (/^['"]public['"]/.test(kind) && prop(node, 'caller')) return 'public'
  if (/^['"]system['"]/.test(kind) && prop(node, 'name')) return `system:${value(prop(node, 'name')).replace(/^['"]|['"]$/g, '')}`
  return null
}

/** `dosya#işlev ne`, her yer için bir satır. Değişkenden ya da yardımcıdan gelen yetki, çağrıda kaynak metniyle görünür. */
function sites(file: string, text: string): string[] {
  const out: string[] = []
  const walk = (node: ts.Node, fn: string): void => {
    fn = unitName(node) ?? fn
    const add = (what: string): void => void out.push(`${file}#${fn} ${what}`)
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ENTRY.has(node.expression.text)) {
      const arg = node.arguments[0]!
      const what = authority(arg) ?? (ts.isCallExpression(arg) ? `${arg.expression.getText()}()` : arg.getText())
      if (what !== 'null') add(`${node.expression.text} ${what}`)
    }
    const direct = ts.isCallExpression(node.parent ?? node) && ENTRY.has((node.parent as ts.CallExpression).expression?.getText())
    const literal = authority(node)
    if (literal && !direct) add(`literal ${literal}`)
    if (ts.isObjectLiteralExpression(node)) {
      const aux = value(prop(node, 'aux'))
      if (aux && aux !== 'false') add(`aux ${aux}`)
    }
    // Takma adla ya da değer olarak kullanım taramayı atlatır.
    if (ts.isIdentifier(node) && ENTRY.has(node.text)) {
      const p = node.parent
      const known = (ts.isCallExpression(p) && p.expression === node) || (ts.isImportSpecifier(p) && !p.propertyName) || (ts.isExportSpecifier(p) && !p.propertyName) || ts.isFunctionDeclaration(p)
      if (!known) add(`reference ${node.text}`)
    }
    ts.forEachChild(node, (child) => walk(child, fn))
  }
  walk(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true), '')
  return out
}

/** `aux aux` iki satırı seçeneği aynen taşıyan katmandır. */
const EXPECTED = [
  'src/agents/quota.ts#flush runInContext system:quota',
  'src/audit/service.ts#tick runInContext system:audit',
  'src/backup/restore.ts#restoreBackup runInContext system:restore',
  'src/cli.ts# runInContext system:cli',
  'src/cli/demo-seed.ts#asCli runInContext system:cli',
  'src/git/service.ts#onDecided runInContext system:git-action',
  'src/http/api.ts#asAuth runInContext system:auth',
  'src/jobs/runner.ts#runJob runInContext system:name',
  'src/main.ts#main runInContext system:lifecycle',
  'src/main.ts#main runInContext system:schedules',
  'src/mcp/registry.ts#auditDenied runInContext system:auth',
  'src/mcp/route.ts#mcpPlugin runInContext system:auth',
  'src/notifications/external.ts#tick runInContext system:external',
  'src/mcp/registry.ts#registerTools runInContext r.authority()',
  'src/auth/dev-login.ts#issue declareAuthority public',
  'src/http/api.ts#apiPlugin declareAuthority public',
  'src/http/api.ts#apiPlugin declareAuthority recheckAuthority()',
  'src/http/api.ts#apiPlugin declareAuthority recheckAuthority()',
  'src/mcp/route.ts#mcpPlugin declareAuthority authority()',
  'src/agents/quota.ts#flush aux true',
  'src/agents/service.ts#authenticateBearer aux true',
  'src/agents/service.ts#noteCeoActionDenied aux true',
  'src/audit/service.ts#appendDeniedAsync aux true',
  'src/auth/challenges.ts#consume aux true',
  'src/auth/challenges.ts#create aux true',
  'src/auth/identity.ts#onAssertionFailure aux true',
  'src/auth/identity.ts#verifyBound aux true',
  'src/auth/password-auth.ts#countFailure aux true',
  'src/auth/password-auth.ts#reauth aux true',
  'src/auth/password-auth.ts#recordFailure aux true',
  'src/auth/sessions.ts#authenticate aux true',
  'src/auth/sessions.ts#rotateCsrf aux true',
  'src/core/idempotency.ts#beginAsync aux true',
  'src/core/idempotency.ts#finishAsync aux true',
  'src/files/store.ts#releaseAsync aux true',
  'src/idempotency.ts#beginAsync aux true',
  'src/idempotency.ts#finishAsync aux true',
  'src/core/tx.ts#attempt aux aux',
  'src/db/async.ts#scope aux aux',
]

const files = readdirSync(`${root}src`, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts')).map((f) => `src/${f}`)

describe('yeniden denetimsiz yerler', () => {
  it('system, public ve aux yerleri sabit listedekilerdir', () => {
    expect(files.flatMap((f) => sites(f, readFileSync(root + f, 'utf8'))).sort()).toEqual([...EXPECTED].sort())
  })

  it('tarama doğrudan, değişkenle ve takma adla yazılanı yakalar; Principal ve yorum sayılmaz', () => {
    const scan = (text: string): string[] => sites('a.ts', text)
    expect(scan("function f() { runInContext({ kind: 'system', name: 'x' }, g) }")).toEqual(['a.ts#f runInContext system:x'])
    expect(scan("const S = { kind: 'system', name: 'x' }; function f() { runInContext(S, g) }")).toEqual(['a.ts#S literal system:x', 'a.ts#f runInContext S'].map((s) => s.replace('#S ', '# ')))
    expect(scan("function f() { if (a) declareAuthority({ kind: 'public', caller: ip }) }")).toEqual(['a.ts#f declareAuthority public'])
    expect(scan('function f() { db.tx(g, { aux: true }) }')).toEqual(['a.ts#f aux true'])
    expect(scan("import { runInContext as r } from 'x'")).toEqual(['a.ts# reference runInContext'])
    expect(scan("// runInContext(S)\nconst p = { kind: 'system', job: 'x' }; function f() { runInContext(null, g); db.tx(g, { aux: false }) }")).toEqual([])
  })
})

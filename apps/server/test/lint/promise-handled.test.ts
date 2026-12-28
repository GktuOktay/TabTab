import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

// Spec 0031 Ek D: kurallar gerçek eslint.config.js üzerinden sınanır. Metin, var olan bir dosyanın yerine denetlenir
// (tür bilgisi yalnız tsconfig.lint.json'daki dosyalar için vardır).
const root = fileURLToPath(new URL('../../', import.meta.url))
// CI=true typescript-eslint'i "tek çalıştırma" sanır ve diskteki dosyayı denetler; metin verildiği için kapatılır.
process.env.TSESTREE_SINGLE_RUN = 'false'
const eslint = new ESLint({ cwd: root })

const PRELUDE = `
import { AsyncLocalStorage } from 'node:async_hooks'
import type { FastifyInstance, FastifyReply } from 'fastify'
import type { AsyncDb } from '../db/async.js'
interface Row { id: string }
declare function p(x?: unknown): Promise<Row>
declare function ok(): Promise<boolean>
declare function assertWritable(): Promise<void>
declare function auditDenial(): Promise<void>
declare function sar<T>(f: () => T): T
declare function log(e: unknown): void
declare function expect(v: unknown): { toBeTruthy(): void; resolves: { toBe(v: unknown): Promise<void> }; rejects: { toThrow(): Promise<void> } }
declare const tx: { attempt<R>(fn: () => R): R }
declare const app: FastifyInstance
declare const reply: FastifyReply
declare const plugin: (app: FastifyInstance) => Promise<void>
declare const als: AsyncLocalStorage<number>
declare const db: AsyncDb
declare const xs: number[]
declare const c0: boolean
declare const x: Row
`

/** `body` async bir işlevin içinde denetlenir; bulunan kural adlarını döndürür. */
async function lint(body: string, file = 'src/app.ts'): Promise<string[]> {
  const [result] = await eslint.lintText(`${PRELUDE}export async function sample(): Promise<unknown> {\n${body}\n}\n`, { filePath: root + file })
  const fatal = result!.messages.find((m) => m.fatal)
  if (fatal) throw new Error(fatal.message)
  return result!.messages.map((m) => m.ruleId!).filter((r) => !['@typescript-eslint/no-unused-vars', 'no-empty'].includes(r))
}

const HANDLED = 'tabtab/promise-handled'
const RED: [string, string, string?][] = [
  ['const c = c0 && p()', HANDLED],
  ['return { k: p() }', HANDLED],
  ['void p()', HANDLED],
  ['return c0 && p()', HANDLED],
  ['return { ready: p() }', HANDLED],
  ['if (!p()) return 1', HANDLED],
  ['if (await ok() && p()) return 1', HANDLED],
  ['const r = xs.map(async (n) => n)\nreturn r', HANDLED],
  ['return xs.filter(async (n) => n > 0)', '@typescript-eslint/no-misused-promises'],
  ['return xs.some(async (n) => n > 0)', '@typescript-eslint/no-misused-promises'],
  ['return xs.every(async (n) => n > 0)', '@typescript-eslint/no-misused-promises'],
  ['reply.send({ a: p() })', HANDLED],
  ['const y = p() as unknown as Row\nreturn y', HANDLED],
  ['expect(p()).toBeTruthy()', HANDLED],
  ['try { return p() } catch { return 1 }', HANDLED],
  ['try { return p() } finally { log(1) }', HANDLED],
  ['try { return p() } catch {}', '@typescript-eslint/return-await'],
  ['sar(() => p())', HANDLED],
  ['await sar(async () => 1)', HANDLED],
  ['tx.attempt(() => p())', HANDLED],
  ["app.addHook('preHandler', async () => { assertWritable() })", '@typescript-eslint/no-floating-promises'],
  ['app.setErrorHandler(() => { auditDenial() })', '@typescript-eslint/no-floating-promises'],
  ['const y = p().catch(log)\nreturn y', HANDLED],
  ['als.enterWith(1)', 'no-restricted-properties'],
  ["return db.get('SELECT 1')", 'tabtab/no-data-layer-call', 'src/work/issues.ts'],
  ["await db.all('SELECT 1')", 'tabtab/no-data-layer-call', 'src/work/issues.ts'],
  ["await db.run('SELECT 1')", 'tabtab/no-data-layer-call', 'src/work/issues.ts'],
  ['await db.tx(async () => 1)', 'tabtab/no-data-layer-call', 'src/work/issues.ts'],
]

const GREEN: [string, string?][] = [
  ['await p()'],
  ['return p()'],
  ['const f = () => p()\nreturn f'],
  ['await Promise.all(xs.map(async (n) => n))'],
  ['await Promise.all(Array.from({ length: 2 }, async () => 1))'],
  ['await Promise.allSettled([p(), ...xs.map((n) => p(n))])'],
  ['p().catch(log)'],
  ['await expect(p()).resolves.toBe(1)\nawait expect(p()).rejects.toThrow()'],
  ['await (c0 ? p() : ok())'],
  ['reply.send(x)'],
  ['app.register(plugin)'],
  ["return db.get('SELECT 1')", 'src/work/repo.ts'],
  ['return new Map<string, number>().get("a")', 'src/work/issues.ts'],
]

// Düz yapılandırmada sonraki blok öncekini ezer: eski yasaklar yeni bloktan sonra da yanmalı.
const KEPT: [string, string, string][] = [
  ["declare const r: { cookies: unknown }\nreturn r.cookies", 'no-restricted-syntax', 'src/app.ts'],
  ["declare const request: { id: string }\nreturn request.id", 'no-restricted-syntax', 'src/auth/session-cookie.ts'],
  ["declare const s: { prepare(q: string): void }\ns.prepare('x')", 'no-restricted-syntax', 'src/work/issues.ts'],
  ["declare const s: { exec(q: string): void }\ns.exec('x')", 'no-restricted-syntax', 'src/work/issues.ts'],
  ["declare const r: { cookies: unknown }\nreturn r.cookies", 'no-restricted-syntax', 'src/work/issues.ts'],
]

describe('spec 0031 Ek D: lint kuralları', { timeout: 60_000 }, () => {
  it.each(RED)('kırmızı: %s', async (body, rule, file) => {
    expect(await lint(body, file)).toContain(rule)
  })

  it.each(GREEN)('yeşil: %s', async (body, file) => {
    expect(await lint(body, file)).toEqual([])
  })

  it.each(KEPT)('eski yasak sürer: %s (%s, %s)', async (body, rule, file) => {
    expect(await lint(body, file)).toContain(rule)
  })

  it('src/mcp `**/db/*` import yasağı sürer (E-2)', async () => {
    const [r] = await eslint.lintText("import { runInContext } from '../db/async.js'\nexport const a = runInContext\n", { filePath: root + 'src/mcp/route.ts' })
    expect(r!.messages.map((m) => m.ruleId)).toContain('no-restricted-imports')
  })

  it('test dosyaları da kapsamdadır; gereksiz eslint-disable hatadır', async () => {
    expect(await lint('void p()', 'test/app.test.ts')).toContain(HANDLED)
    const [r] = await eslint.lintText('// eslint-disable-next-line no-console\nexport const a = 1\n', { filePath: root + 'src/app.ts' })
    expect(r!.messages).toMatchObject([{ severity: 2 }])
  })
})

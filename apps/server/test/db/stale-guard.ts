// Bayat okuma bekçisi (spec-0031 R-7, Ek C). `vitest.config.ts` bunu hem `setupFiles` (bekçi) hem `globalSetup` (liste üretimi) olarak yükler.
// Akışta yazma işlemi dışında okunan tablo, sonraki yazma işleminde yeniden okunmadıysa `stale_read`. Bulgu fırlatılmaz (ürün kodu
// yutamasın, davranış değişmesin): biriktirilir, `afterEach`/`afterAll` testi kırar. İşlem dışında tek başına koşan yazma komutu da
// tek komutluk yazma işlemidir (async yolda zaten öyle koşar; senkron yolda sayılmasa çeviri listeyi büyütürdü).
// STALE_GUARD=off kapatır, =write `bayat-okuma.json`'ı yeniden üretir (süzgeçsiz tam paketle).
// Görmedikleri (Ek C): koşmayan yol; yeniden okuyup eski değişkeni kullanan kod; süreç belleği; akış dışı, CLI ve ikinci süreç.
import { AsyncLocalStorage } from 'node:async_hooks'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Trace } from '../../src/db/async.js'

const root = fileURLToPath(new URL('../..', import.meta.url))
export const LIST_FILE = join(root, 'test/db/bayat-okuma.json')
/** Git'in gördüğü yol (depo kökünden). */
const LIST_IN_REPO = 'apps/server/test/db/bayat-okuma.json'
const PARTS = join(tmpdir(), `tabtab-stale-${createHash('sha256').update(root).digest('hex').slice(0, 12)}`)
const MODE = process.env.STALE_GUARD ?? 'on'

export interface Row {
  file: string
  function: string
  table: string
  reason: string
  /** Koşullu yazma ile korunan satır: yarış testi zorunlu. */
  conditional?: boolean
  test?: { file: string; name: string }
}

export interface Finding {
  file: string
  function: string
  table: string
  line: number
  /** Okunan tablo o işlemde yazılmadı. */
  cross: boolean
}

export const keyOf = (r: { file: string; function: string; table: string }): string => `${r.file}|${r.function}|${r.table}`
export const readList = (): Row[] => JSON.parse(readFileSync(LIST_FILE, 'utf8')) as Row[]
export const unlisted = (found: Finding[], rows: Row[]): Finding[] => {
  const known = new Set(rows.map(keyOf))
  // Gürültü sınırı (Ek C): ilk liste 238 satırdı (> 150); yalnız "okunan tablo = yazılan tablo" kırar, tablolar arası raporlanır.
  return found.filter((f) => !f.cross && !known.has(keyOf(f)))
}

/* ---------- SQL ---------- */

const parsed = new Map<string, { reads: string[]; writes: string[] }>()

export function tablesOf(sql: string): { reads: string[]; writes: string[] } {
  let t = parsed.get(sql)
  if (t) return t
  const text = sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'/g, ' ')
  const names = (re: RegExp): string[] => [...new Set([...text.matchAll(re)].map((m) => m[1]!.toLowerCase()))]
  const ctes = new Set(names(/\b(\w+)\s*(?:\([^()]*\)\s*)?\bAS\s*(?:NOT\s+)?(?:MATERIALIZED\s*)?\(/gi))
  // `DELETE FROM` okuma değildir; `FROM x(` tablo değerli işlevdir.
  const reads = names(/(?<!\bDELETE\s+)\b(?:FROM|JOIN)\s+"?([a-z_]\w*)\b"?(?!\s*\()/gi).filter((n) => !ctes.has(n))
  const writes = names(/\b(?:INSERT(?:\s+OR\s+\w+)?\s+INTO|REPLACE\s+INTO|UPDATE(?:\s+OR\s+\w+)?|DELETE\s+FROM)\s+"?([a-z_]\w*)/gi).filter((n) => n !== 'set')
  if (parsed.size > 5_000) parsed.clear()
  parsed.set(sql, (t = { reads, writes }))
  return t
}

/* ---------- okuyan yer ---------- */

const FRAME = /^\s*at (?:(.+?) \()?(?:file:\/\/)?([^()]+?):(\d+):\d+\)?$/
const OWN = /\/apps\/server\/((?:src|test)\/(?!db\/(?:async|stale-guard)\.ts).+)$/
const PRODUCT = /^(src\/|test\/db\/stale-guard\.test\.ts$)/

/**
 * Komutu veren yer: köprü ve bekçi dışındaki en içteki kare. Test koduysa (ör. yarış testinin ürün çağrısının içinden koştuğu
 * "başka aktör" yazması) null. Adsız geri çağrıda aynı dosyadaki ilk adlı kare işlevdir.
 */
function place(at: Error): { file: string; function: string; line: number } | null {
  let found: { file: string; line: number } | null = null
  for (const l of (at.stack ?? '').split('\n')) {
    const m = FRAME.exec(l)
    const file = m && OWN.exec(m[2]!)?.[1]
    if (!m || !file || (found && file !== found.file)) continue
    if (!found && !PRODUCT.test(file)) return null
    found ??= { file, line: Number(m[3]) }
    const name = m[1]?.replace(/^(async |new )+/, '').replace(/^Object\./, '')
    if (name && !name.includes('<anonymous>')) return { ...found, function: name }
  }
  return found && { ...found, function: '<anonymous>' }
}

function capture(): Error {
  const limit = Error.stackTraceLimit
  Error.stackTraceLimit = 40
  const e = new Error()
  Error.stackTraceLimit = limit
  return e
}

/* ---------- kayıt ve karşılaştırma ---------- */

/** Akışın işlem dışında okudukları: tablo -> okuma anının yığınları. */
type Reads = Map<string, Error[]>
interface Open {
  flow: object
  reads: Reads
  writes: Set<string>
}

const flows = new WeakMap<object, Reads>()
const open = new WeakMap<object, Open>()
const jobs = new AsyncLocalStorage<object>()
let found = new Map<string, Finding>()

export function take(): Finding[] {
  const out = [...found.values()]
  found = new Map()
  return out
}

function keep(flow: object, reads: Reads): void {
  let mine = flows.get(flow)
  if (!mine) flows.set(flow, (mine = new Map()))
  for (const [table, at] of reads) mine.set(table, [...(mine.get(table) ?? []), ...at])
}

function compare(flow: object, inside: ReadonlyMap<string, unknown>, writes: ReadonlySet<string>): void {
  for (const [table, at] of flows.get(flow) ?? []) {
    if (inside.has(table)) continue
    for (const e of at) {
      const p = place(e)
      if (!p) continue
      const cross = !writes.has(table)
      const key = keyOf({ ...p, table })
      if (!found.has(key) || (!cross && found.get(key)!.cross)) found.set(key, { ...p, table, cross })
    }
  }
}

export const trace: Trace = {
  query(hookFlow, sql, tx) {
    const flow = jobs.getStore() ?? hookFlow
    if (!flow) return
    const t = tablesOf(sql)
    const at = tx === null && t.writes.length === 0 ? capture() : null
    const reads: Reads = new Map(t.reads.map((r) => [r, at ? [at] : []]))
    if (at) return keep(flow, reads)
    // Tek komutluk yazma: yalnız ürün kodundan. Yarış testinin akışın ortasında koştuğu "başka aktör" yazması bulgu değildir.
    if (tx === null) return place(capture()) ? compare(flow, reads, new Set(t.writes)) : undefined
    let o = open.get(tx)
    if (!o) open.set(tx, (o = { flow, reads: new Map(), writes: new Set() }))
    // İşlem içindeki okumanın yeri de tutulur: işlem hiçbir şey yazmazsa dışarıda okuma sayılır.
    if (o.writes.size === 0 && t.writes.length === 0) {
      const here = capture()
      for (const r of t.reads) o.reads.set(r, [...(o.reads.get(r) ?? []), here])
    } else for (const r of t.reads) if (!o.reads.has(r)) o.reads.set(r, [])
    for (const w of t.writes) o.writes.add(w)
  },
  end(tx, committed) {
    const o = open.get(tx)
    if (!o) return
    open.delete(tx)
    if (o.writes.size === 0) keep(o.flow, o.reads)
    else if (committed) compare(o.flow, o.reads, o.writes)
  },
}

/* ---------- liste: meta denetimler ---------- */

/** Yarış testinin adı dosyada `it`/`test` olarak duruyor ve atlanmamış mı; sorun yoksa null. */
export function raceTestProblem(t: Row['test']): string | null {
  if (!t) return 'yarış testi yazılmamış'
  let text: string
  try {
    text = readFileSync(join(root, t.file), 'utf8')
  } catch {
    return `test dosyası yok: ${t.file}`
  }
  const name = t.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (!new RegExp(`\\b(?:it|test)(?:\\.each\\([^\\n]*?\\))?\\(\\s*['"\`]${name}['"\`]`).test(text)) return `test bulunamadı: ${t.name}`
  return /\b(?:it|test|describe)\.(?:skip|todo|only|skipIf|runIf)\b/.test(text) ? `dosyada atlanan test var: ${t.file}` : null
}

/** Taban dalın listesi; tabanda dosya yoksa null (ilk liste). Taban çözülemezse hata. */
export function baseList(ref = process.env.STALE_GUARD_BASE || (process.env.GITHUB_BASE_REF ? `origin/${process.env.GITHUB_BASE_REF}` : 'origin/dev')): Row[] | null {
  const git = (...args: string[]): string => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  let commit: string
  try {
    commit = git('merge-base', ref, 'HEAD')
  } catch (e) {
    throw new Error(`bayat okuma listesi: taban çözülemedi (${ref}); STALE_GUARD_BASE ile verin`, { cause: e })
  }
  if (git('ls-tree', '--name-only', commit, '--', `:/${LIST_IN_REPO}`) === '') return null
  return JSON.parse(git('show', `${commit}:${LIST_IN_REPO}`)) as Row[]
}

export const added = (base: Row[] | null, rows: Row[]): string[] => {
  if (!base) return []
  const known = new Set(base.map(keyOf))
  return rows.map(keyOf).filter((k) => !known.has(k))
}

/* ---------- kurulum ---------- */

// Test sürecinde bekçi. Test dosyası bu modülü içe aktarınca aynı örneği alır.
if (process.env.VITEST_WORKER_ID && MODE !== 'off') {
  const { afterAll, afterEach, expect } = await import('vitest')
  const { setTrace } = await import('../../src/db/async.js')
  const { JobRunner } = await import('../../src/jobs/runner.js')
  setTrace(trace)
  // İş akışı: her iş koşusu kendi akışıdır (üretim kodunda iş bağlamı yok; `runInContext` yetki davranışını değiştirirdi).
  const runJob = JobRunner.prototype.runJob
  JobRunner.prototype.runJob = function (this: InstanceType<typeof JobRunner>, name: string) {
    // eslint-disable-next-line tabtab/promise-handled -- `als.run` imzası geneldir; söz çağırana olduğu gibi döner
    return jobs.run({}, () => runJob.call(this, name))
  }

  const seen: Finding[] = []
  const check = (): void => {
    const now = take()
    if (MODE === 'write') {
      seen.push(...now)
      return
    }
    const bad = unlisted(now, readList())
    if (bad.length > 0) throw new Error(`stale_read (listede yok):\n${bad.map((f) => `  ${f.file}:${f.line} ${f.function} tablo=${f.table}`).join('\n')}`)
  }
  afterEach(check)
  afterAll(() => {
    check()
    if (MODE !== 'write') return
    mkdirSync(PARTS, { recursive: true })
    writeFileSync(join(PARTS, `${createHash('sha256').update(String(expect.getState().testPath)).digest('hex')}.json`), JSON.stringify(seen))
  })
}

/** `globalSetup`: yazma kipinde işçi çıktıları birleştirilir; var olan satırın gerekçesi ve testi korunur. */
export default function setup(): (() => void) | undefined {
  if (MODE !== 'write') return
  rmSync(PARTS, { recursive: true, force: true })
  return () => {
    const all = new Map<string, Finding>()
    for (const f of readdirSync(PARTS).sort()) {
      for (const x of JSON.parse(readFileSync(join(PARTS, f), 'utf8')) as Finding[]) {
        const k = keyOf(x)
        if (!all.has(k) || !x.cross) all.set(k, x)
      }
    }
    let old: Row[] = []
    try {
      old = readList()
    } catch {
      // ilk üretim
    }
    const prior = new Map(old.map((r) => [keyOf(r), r]))
    const keys = [...all.keys()].filter((k) => !all.get(k)!.cross).sort()
    const rows = keys.map((k) => {
      const f = all.get(k)!
      return prior.get(k) ?? { file: f.file, function: f.function, table: f.table, reason: '' }
    })
    writeFileSync(LIST_FILE, `[\n${rows.map((r) => `  ${JSON.stringify(r)}`).join(',\n')}\n]\n`)
    writeFileSync(join(PARTS, 'ozet.json'), JSON.stringify([...all.keys()].sort().map((k) => all.get(k)), null, 1))
    console.warn(`bayat okuma: ${rows.length} satır; ${all.size - rows.length} tablolar arası bulgu yalnız raporda: ${join(PARTS, 'ozet.json')}`)
  }
}

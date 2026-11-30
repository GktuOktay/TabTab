/**
 * Test sayımı (spec-0001 §17.1, KA-29). `it(`/`test(` çağrılarını dosya başına sayar.
 *   node scripts/count-tests.ts            güncel sayımı yazdırır
 *   node scripts/count-tests.ts --write    scripts/test-tabani.json içindeki `current` bölümünü günceller
 *   node scripts/count-tests.ts --check    taban dosyalarının hiçbirinde sayı azalmadıysa 0, aksi halde 1 ile çıkar
 * Taban (`baseline`) elle değişmez: T-4 başında bugünkü (ce2d3b4) sayımdır. Kaldırılan testler `changed` listesine gerekçesiyle yazılır.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const root = join(import.meta.dirname, '..')
const BASELINE_FILE = join(root, 'scripts/test-tabani.json')
const TEST_RE = /\.test\.(ts|tsx)$/
const CALL_RE = /^\s*(?:it|test)(?:\.(?:each|skip|only))?\s*\(/gm

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name.startsWith('.')) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (TEST_RE.test(name)) out.push(p)
  }
  return out
}

function count(): Record<string, number> {
  const res: Record<string, number> = {}
  for (const base of ['apps', 'packages']) {
    for (const f of walk(join(root, base))) res[relative(root, f)] = (readFileSync(f, 'utf8').match(CALL_RE) ?? []).length
  }
  return Object.fromEntries(Object.entries(res).sort(([a], [b]) => a.localeCompare(b)))
}

const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0)
const mode = process.argv[2]
const current = count()

if (mode === '--write') {
  const file = JSON.parse(readFileSync(BASELINE_FILE, 'utf8'))
  file.current = current
  file.currentTotal = sum(current)
  writeFileSync(BASELINE_FILE, JSON.stringify(file, null, 2) + '\n')
  console.log(`yazıldı: ${file.currentTotal} test (taban ${file.baselineTotal})`)
} else if (mode === '--check') {
  const file = JSON.parse(readFileSync(BASELINE_FILE, 'utf8')) as {
    baseline: Record<string, number>
    baselineTotal: number
    changed?: { path: string; reason: string }[]
  }
  // Gerekçesiyle kaldırılan testler (changed) karşılaştırmadan ve toplam tabandan düşülür.
  const retired = new Set((file.changed ?? []).map((c) => c.path))
  const baseline = Object.fromEntries(Object.entries(file.baseline).filter(([f]) => !retired.has(f)))
  const baselineTotal = file.baselineTotal - [...retired].reduce((a, f) => a + (file.baseline[f] ?? 0), 0)
  const bad = Object.entries(baseline).filter(([f, n]) => (current[f] ?? 0) < n)
  for (const [f, n] of bad) console.error(`AZALDI ${f}: ${n} -> ${current[f] ?? 0}`)
  if (sum(current) < baselineTotal) console.error(`TOPLAM azaldı: ${baselineTotal} -> ${sum(current)}`)
  console.log(`toplam ${sum(current)} (taban ${baselineTotal})`)
  process.exit(bad.length || sum(current) < baselineTotal ? 1 : 0)
} else {
  console.log(JSON.stringify(current, null, 2))
  console.log(`toplam ${sum(current)}`)
}

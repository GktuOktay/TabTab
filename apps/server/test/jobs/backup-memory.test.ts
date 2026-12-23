import { createHash, randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { openDatabase } from '../../src/db/connection.js'
import { migrate } from '../../src/db/migrate.js'

// CB-4: bellekte aynı anda en çok bir dosya baytı. Yedek ayrı bir süreçte (derlenmiş dist) çalışır; tepe RSS'i `resourceUsage().maxRSS` ile ölçülür.
const DIST = pathToFileURL(fileURLToPath(new URL('../../dist/', import.meta.url))).href
const dirs: string[] = []
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

const CHILD = `
import { copyFileSync } from 'node:fs'
const { BackupService } = await import(process.env.DIST + 'backup/service.js')
const { runInline } = await import(process.env.DIST + 'jobs/worker.js')
const enc = { encrypt: async (p, o) => copyFileSync(p, o) }
const svc = new BackupService({ dbPath: process.env.DB, backupDir: process.env.OUT, clock: { now: () => new Date('2026-11-18T02:30:00Z') }, encryptor: enc, exec: runInline, filesDir: process.env.FILES })
const r = await svc.run()
console.log(JSON.stringify({ kind: r.kind, maxRSS: process.resourceUsage().maxRSS }))
`

function measure(n: number, mib: number): { kind: string; maxRSS: number } {
  const dir = mkdtempSync(join(tmpdir(), 'tabtab-mem-'))
  dirs.push(dir)
  const db = openDatabase(join(dir, 'a.db'))
  migrate(db)
  const filesDir = join(dir, 'files')
  const ins = db.prepare('INSERT INTO file (id, sha256, name, mime, size, kind, visibility, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
  for (let i = 0; i < n; i++) {
    const data = randomBytes(mib * 1024 * 1024)
    const sha = createHash('sha256').update(data).digest('hex')
    mkdirSync(join(filesDir, sha.slice(0, 2)), { recursive: true })
    writeFileSync(join(filesDir, sha.slice(0, 2), sha), data)
    ins.run(`f${i}`, sha, 'x', 'application/octet-stream', data.length, 'attachment', 'internal', 'ceo', '2026-11-18T00:00:00.000Z')
  }
  db.close()
  writeFileSync(join(dir, 'child.mjs'), CHILD)
  const r = spawnSync(process.execPath, [join(dir, 'child.mjs')], { env: { PATH: process.env.PATH ?? '', DIST, DB: join(dir, 'a.db'), OUT: join(dir, 'out'), FILES: filesDir }, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(r.stderr)
  return JSON.parse(r.stdout.trim().split('\n').at(-1)!) as { kind: string; maxRSS: number }
}

describe('CB-4 bellek', () => {
  it('30 x 8 MiB dosyalı yedeğin tepe RSS\'i 1 dosyalıdan en çok 100 MiB fazladır', () => {
    const one = measure(1, 8)
    const many = measure(30, 8)
    expect(one.kind).toBe('full')
    expect(many.kind).toBe('full')
    const deltaMiB = (many.maxRSS - one.maxRSS) / 1024
    console.warn(`maxRSS 1x8MiB=${(one.maxRSS / 1024).toFixed(1)} MiB, 30x8MiB=${(many.maxRSS / 1024).toFixed(1)} MiB, fark=${deltaMiB.toFixed(1)} MiB`)
    expect(deltaMiB).toBeLessThanOrEqual(100)
  }, 120_000)
})

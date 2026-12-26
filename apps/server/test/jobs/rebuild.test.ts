import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { verifyChain } from '../../src/audit/verify.js'
import { openDatabase } from '../../src/db/connection.js'

// CB-9 baştan kurma: DERLENMİŞ CLI ve sunucu (alt süreçler), sahte veri. `age` yerine aynı komut satırını konuşan sahte ikili.

const CLI = fileURLToPath(new URL('../../dist/cli.js', import.meta.url))
const MAIN = fileURLToPath(new URL('../../dist/main.js', import.meta.url))
const cleanups: Array<() => void | Promise<void>> = []
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!()
})
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
const NOW = '2026-11-18T00:00:00.000Z'
const PASSWORD = 'Uydurma-Parola-12345!'

const FAKE_AGE = `const fs = require('node:fs'); const a = process.argv.slice(2); const M = Buffer.from('SAHTE-AGE\\n'); const v = (f) => a[a.indexOf(f) + 1]
const input = fs.readFileSync(a.at(-1))
if (a.includes('-d')) { if (!fs.readFileSync(v('-i'), 'utf8').startsWith('AGE-SECRET-KEY-FAKE')) { console.error('no identity matched'); process.exit(1) } fs.writeFileSync(v('-o'), input.subarray(M.length)) }
else { fs.readFileSync(v('-R')); fs.writeFileSync(v('-o'), Buffer.concat([M, input])) }
`

const freePort = (): Promise<number> =>
  new Promise((ok) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo
      s.close(() => ok(port))
    })
  })

async function serve(env: Record<string, string>): Promise<{ base: string; stop: () => Promise<void> }> {
  const port = await freePort()
  const child: ChildProcess = spawn(process.execPath, [MAIN], { env: { ...env, PORT: String(port), HOST: '127.0.0.1', TABTAB_ORIGIN: `http://localhost:${port}` }, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  child.stdout!.on('data', (c: Buffer) => (out += c.toString()))
  child.stderr!.on('data', (c: Buffer) => (out += c.toString()))
  const stop = async (): Promise<void> => {
    if (child.exitCode !== null || child.signalCode !== null) return
    const gone = new Promise((ok) => child.once('exit', ok))
    child.kill('SIGTERM')
    await gone
  }
  cleanups.push(stop)
  const base = `http://localhost:${port}`
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error(`sunucu açılmadı: ${out}`)
    if (await fetch(`${base}/healthz`).then((r) => r.ok, () => false)) return { base, stop }
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`sunucu yanıt vermedi: ${out}`)
}

async function auth(base: string, path: string, body: unknown): Promise<string> {
  const r = await fetch(`${base}/api/v1/auth/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify(body) })
  expect(r.status, await r.clone().text()).toBeLessThan(300)
  return r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
}

describe('CB-9 baştan kurma', () => {
  it('boş klasöre yalnız yedek ve anahtarla: her dosya 200 ve aynı özet, tablo sayıları aynı, zincir geçerli, missing=0, /readyz 200', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tabtab-rebuild-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    const age = join(dir, 'age')
    writeFileSync(`${age}.cjs`, FAKE_AGE)
    writeFileSync(age, `#!/bin/sh\nexec '${process.execPath}' '${age}.cjs' "$@"\n`) // node yolunda boşluk olabilir
    chmodSync(age, 0o755)
    writeFileSync(join(dir, 'pub'), 'age1sahte\n')
    writeFileSync(join(dir, 'key'), 'AGE-SECRET-KEY-FAKE\n')
    const env = (name: string): Record<string, string> => ({ PATH: process.env.PATH ?? '', NODE_ENV: 'test', TABTAB_DATA_DIR: join(dir, name, 'data'), TABTAB_BACKUP_DIR: join(dir, name, 'backups'), TABTAB_AGE_BIN: age, TABTAB_BACKUP_RECIPIENTS: join(dir, 'pub'), TABTAB_VERSION: '1.2.3' })
    const cli = (name: string, args: string[]) => spawnSync(process.execPath, [CLI, ...args], { env: env(name), encoding: 'utf8' })
    const dbOf = (name: string): string => join(dir, name, 'data', 'tabtab.db')
    const counts = (name: string): Record<string, number> => {
      const db = openDatabase(dbOf(name), { readonly: true })
      try {
        const t = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql NOT LIKE '%VIRTUAL%'").all() as Array<{ name: string }>
        return Object.fromEntries(t.map(({ name: n }) => [n, (db.prepare(`SELECT COUNT(*) AS c FROM "${n}"`).get() as { c: number }).c]))
      } finally {
        db.close()
      }
    }

    // Kaynak: gerçek sunucuda yönetici, sonra 22 dosya + logo + paylaşılan bayt.
    mkdirSync(join(dir, 'eski', 'data'), { recursive: true })
    const src = await serve(env('eski'))
    await auth(src.base, 'setup-admin', { username: 'deneme', password: PASSWORD })
    await src.stop()
    const shas = new Set<string>()
    const db = openDatabase(dbOf('eski'))
    const store = (b: Buffer): string => {
      const s = sha(b)
      const d = join(dir, 'eski', 'data', 'files', s.slice(0, 2))
      mkdirSync(d, { recursive: true })
      writeFileSync(join(d, s), b)
      shas.add(s)
      return s
    }
    const row = db.prepare('INSERT INTO file (id, sha256, name, mime, size, kind, project_id, visibility, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    const logo = store(randomBytes(3000))
    db.prepare('INSERT INTO project (id, code, title, start_date, target_date, created_at, updated_at, logo_sha) VALUES (?,?,?,?,?,?,?,?)').run('P1', 'SR', 'Deneme', '2026-01-01', '2026-12-31', NOW, NOW, logo)
    row.run('logo', logo, 'logo.png', 'image/png', 3000, 'logo', 'P1', 'customer', 'ceo', NOW)
    for (let i = 0; i < 22; i++) row.run(`f${i}`, store(randomBytes(1000 + i * 997)), `belge ${i}.pdf`, 'application/pdf', 1000 + i * 997, 'attachment', i % 2 ? 'P1' : null, 'internal', 'ceo', NOW)
    const shared = [...shas].at(-1)!
    row.run('paylasilan', shared, 'kopya.pdf', 'application/pdf', 1000 + 21 * 997, 'attachment', 'P1', 'internal', 'ceo', NOW)
    db.close()

    const b = cli('eski', ['backup'])
    expect(b.status, b.stderr).toBe(0)
    const m = /^backup ok: (\S+) \(/.exec((b.stdout + b.stderr).split('\n')[0]!)
    expect(m, b.stdout + b.stderr).not.toBeNull()
    expect(m![1]).toMatch(/daily-\d{8}\.full\.age$/)
    expect(b.stderr).not.toContain('UYARI')
    const before = counts('eski')

    const r = cli('yeni', ['restore', m![1]!, '--identity', join(dir, 'key')])
    expect(r.status, r.stderr).toBe(0)
    expect(r.stderr.trim().split('\n').at(-1)).toMatch(new RegExp(`^restore ok: seq=\\d+ lost=0 preRestoreBackup=- files=${shas.size} written=${shas.size} present=0 missing=0$`))
    expect(counts('yeni')).toEqual({ ...before, audit_event: before.audit_event! + 1, audit_anchor: before.audit_anchor! + 1, notification: before.notification! + 1 })
    expect(readdirSync(join(dir, 'yeni', 'backups'))).toEqual([])

    const dst = await serve(env('yeni'))
    const cookie = await auth(dst.base, 'login', { username: 'deneme', password: PASSWORD })
    const rdb = openDatabase(dbOf('yeni'), { readonly: true })
    cleanups.push(() => void rdb.close())
    const rows = rdb.prepare('SELECT sha256 FROM file').all() as Array<{ sha256: string }>
    expect(rows).toHaveLength(24)
    for (const f of rows) {
      const g = await fetch(`${dst.base}/api/v1/files/${f.sha256}`, { headers: { cookie } })
      expect(g.status).toBe(200)
      expect(sha(Buffer.from(await g.arrayBuffer()))).toBe(f.sha256)
    }
    expect((await fetch(`${dst.base}/readyz`)).status).toBe(200)
    expect(verifyChain(rdb).ok).toBe(true)
  })
})

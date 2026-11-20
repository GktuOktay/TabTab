import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ROOT } from './stack.js'

// İkinci TabTab örneği (taşıma e2e'si): global kurulumun derlediği sunucu ve ön yüz paketini (E2E_DIR/web) yeniden kullanır, ayrı bir
// veritabanı ve portta çalışır. Derleme yapmaz; global-setup çalışmış olmalıdır.

export interface SecondStack {
  origin: string
  dir: string
  stop(): Promise<void>
}

const freePort = (): Promise<number> =>
  new Promise((ok, fail) => {
    const s = createServer()
    s.once('error', fail)
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number }
      s.close(() => ok(port))
    })
  })

export async function startSecondStack(): Promise<SecondStack> {
  const first = process.env.E2E_DIR
  if (!first) throw new Error('E2E_DIR yok: global kurulum çalışmadı')
  const dir = mkdtempSync(join(tmpdir(), 'tabtab-e2e2-'))
  const port = await freePort()
  const origin = `http://localhost:${port}`
  mkdirSync(join(dir, 'repos'))
  // Kurulum sihirbazının yedek adımı (global kurulumla aynı sahte age): sihirbaz tamamlanabilsin.
  writeFileSync(join(dir, 'backup.pub'), 'age1' + 'q'.repeat(58) + '\n')
  writeFileSync(join(dir, 'fake-age.sh'), '#!/bin/sh\n[ "$1" = "--version" ] && exit 0\ncp "$5" "$4"\n')
  chmodSync(join(dir, 'fake-age.sh'), 0o755)
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    NODE_ENV: 'development',
    HOST: '127.0.0.1',
    PORT: String(port),
    TABTAB_ORIGIN: origin,
    TABTAB_RP_ID: 'localhost',
    TABTAB_DATA_DIR: dir,
    TABTAB_DB_FILE: join(dir, 'tabtab.db'),
    TABTAB_JOBS: 'off',
    TABTAB_LOG_LEVEL: 'warn',
    TABTAB_WEB_DIR: join(first, 'web'),
    TABTAB_BACKUP_DIR: join(dir, 'backups'),
    TABTAB_BACKUP_RECIPIENTS: join(dir, 'backup.pub'),
    TABTAB_AGE_BIN: join(dir, 'fake-age.sh'),
    TABTAB_GIT_ROOT: join(dir, 'repos'),
    TABTAB_GIT_EXECUTOR: 'fake',
  }
  const cwd = join(ROOT, 'apps/server')
  execFileSync('node', ['dist/cli.js', 'migrate'], { cwd, env, stdio: 'ignore' })
  const logs: string[] = []
  const child: ChildProcess = spawn('node', ['dist/main.js'], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout?.on('data', (d: Buffer) => logs.push(d.toString()))
  child.stderr?.on('data', (d: Buffer) => logs.push(d.toString()))
  const end = Date.now() + 30_000
  for (;;) {
    if (child.exitCode !== null) throw new Error(`ikinci sunucu çıktı (${child.exitCode}):\n${logs.join('')}`)
    try {
      if ((await fetch(`${origin}/healthz`)).ok) break
    } catch {
      /* henüz dinlemiyor */
    }
    if (Date.now() > end) throw new Error(`ikinci sunucu hazır olmadı:\n${logs.join('')}`)
    await new Promise((r) => setTimeout(r, 200))
  }
  return {
    origin,
    dir,
    async stop() {
      child.kill('SIGTERM')
      await new Promise((r) => setTimeout(r, 300))
      if (child.exitCode === null) child.kill('SIGKILL')
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

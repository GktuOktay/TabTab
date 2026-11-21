import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** e2e sunucusunun CEO istek sınırı (dakikada); `waitForBudget` aynı değeri kullanır. */
export const CEO_RATE_PER_MIN = 20_000

// Geçici DB ile gerçek sunucu + `VITE_DATA_SOURCE=http` ile derlenmiş ön yüz (sunucu statik sunar: üretimle aynı tek origin).

const here = dirname(fileURLToPath(import.meta.url))
export const ROOT = resolve(here, '../..')

export interface Stack {
  origin: string
  port: number
  dir: string
  dbFile: string
  env: Record<string, string>
  child: ChildProcess
  logs: string[]
  /** Kök dizinde sunucu CLI'ı (`enroll-code` vb.); stdout döner. */
  cli(cmd: string): string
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

async function waitHealthy(origin: string, child: ChildProcess, logs: string[]): Promise<void> {
  const end = Date.now() + 30_000
  while (Date.now() < end) {
    if (child.exitCode !== null) throw new Error(`sunucu çıktı (${child.exitCode}):\n${logs.join('')}`)
    try {
      if ((await fetch(`${origin}/healthz`)).ok) return
    } catch {
      /* henüz dinlemiyor */
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error(`sunucu 30 sn içinde hazır olmadı:\n${logs.join('')}`)
}

export async function startStack(): Promise<Stack> {
  const run = (cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env) => execFileSync(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' })

  // Derleme: sunucu (tsc -b apps/server, artımlı; ön yüz tip denetimi lint/typecheck işinde) ve ön yüz (http modu, geçici dizine).
  run('npx', ['tsc', '-b', 'apps/server'], ROOT)
  const dir = mkdtempSync(join(tmpdir(), 'tabtab-e2e-'))
  const webDir = join(dir, 'web')
  run('npx', ['vite', 'build', '--outDir', webDir, '--emptyOutDir', '--logLevel', 'error'], join(ROOT, 'apps/web'), { ...process.env, VITE_DATA_SOURCE: 'http' })

  const port = await freePort()
  const origin = `http://localhost:${port}`
  const dbFile = join(dir, 'tabtab.db')
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    NODE_ENV: 'development',
    HOST: '127.0.0.1',
    PORT: String(port),
    TABTAB_ORIGIN: origin,
    TABTAB_RP_ID: 'localhost',
    TABTAB_DATA_DIR: dir,
    TABTAB_DB_FILE: dbFile,
    TABTAB_JOBS: 'off',
    // Tek CEO oturumu tüm takımı koşar: 600/dk kovası CI sırasında tükenip zincirleme 429 zaman aşımı üretiyordu.
    TABTAB_CEO_RATE_PER_MIN: String(CEO_RATE_PER_MIN),
    TABTAB_LOG_LEVEL: 'warn',
    TABTAB_WEB_DIR: webDir,
    // B4: geçici git kökü + SAHTE yürütücü (hiçbir git komutu yürütülmez; çağrılar `git-fake-executor.log` dosyasına yazılır).
    TABTAB_GIT_ROOT: join(dir, 'repos'),
    TABTAB_GIT_EXECUTOR: 'fake',
    // Kurulum sihirbazı (yedek adımı): yedek dizini + alıcı dosyası + SAHTE age (şifrelemeyi kopyalamaya indirger; yalnız test).
    TABTAB_BACKUP_DIR: join(dir, 'backups'),
    TABTAB_BACKUP_RECIPIENTS: join(dir, 'backup.pub'),
    TABTAB_AGE_BIN: join(dir, 'fake-age.sh'),
  }
  mkdirSync(join(dir, 'repos'))
  writeFileSync(join(dir, 'backup.pub'), 'age1' + 'q'.repeat(58) + '\n')
  writeFileSync(join(dir, 'fake-age.sh'), '#!/bin/sh\n[ "$1" = "--version" ] && exit 0\ncp "$5" "$4"\n')
  chmodSync(join(dir, 'fake-age.sh'), 0o755)
  const cli = (cmd: string): string => execFileSync('node', ['dist/cli.js', cmd], { cwd: join(ROOT, 'apps/server'), env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  cli('migrate')

  const logs: string[] = []
  const child = spawn('node', ['dist/main.js'], { cwd: join(ROOT, 'apps/server'), env, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.on('data', (d: Buffer) => logs.push(d.toString()))
  child.stderr.on('data', (d: Buffer) => logs.push(d.toString()))
  await waitHealthy(origin, child, logs)

  return {
    origin,
    port,
    dir,
    dbFile,
    env,
    child,
    logs,
    cli,
    async stop() {
      if (child.exitCode === null && child.signalCode === null) {
        const exited = new Promise<void>((r) => child.once('exit', () => r()))
        child.kill('SIGTERM')
        await Promise.race([exited, new Promise((r) => setTimeout(r, 3_000))])
      }
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

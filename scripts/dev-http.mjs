#!/usr/bin/env node
// `npm run dev:http [-- --port N] [--dev-login]`: gerçek sunucu (development) + Vite (VITE_DATA_SOURCE=http, /api proxy).
// Veri `.dev-data/` altında kalır (git dışı); ilk çalıştırmada migrate + demo-seed. Giriş parolayladır (ADR-0008): süper admin yoksa
// tarayıcıda ilk kurulum sihirbazı açılır (demo verisi yüklü olduğu için kurulum kodu ister: .dev-data/setup-code.txt). `--dev-login`: parolasız yerel oturum (yalnız geliştirme).
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SERVER_DIR = join(ROOT, 'apps/server')
const DATA = join(ROOT, '.dev-data')

const args = process.argv.slice(2)
const flag = (name) => args.includes(name)
const portArg = (() => {
  const i = args.findIndex((a) => a === '--port' || a.startsWith('--port='))
  if (i < 0) return undefined
  return args[i].includes('=') ? args[i].split('=')[1] : args[i + 1]
})()
const webPort = Number(portArg ?? process.env.PORT ?? 5173)
if (!Number.isInteger(webPort) || webPort < 1 || webPort > 65535) {
  console.error('--port geçersiz')
  process.exit(2)
}
const devLogin = flag('--dev-login') || process.env.TABTAB_DEV_LOGIN === '1'

const freePort = () =>
  new Promise((ok, fail) => {
    const s = createServer()
    s.once('error', fail)
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => ok(port))
    })
  })

const run = (cmd, cmdArgs, cwd, env = process.env, stdio = ['ignore', 'pipe', 'inherit']) => execFileSync(cmd, cmdArgs, { cwd, env, stdio, encoding: 'utf8' })

console.log('[dev:http] sunucu derleniyor...')
run('npx', ['tsc', '-b', 'apps/server'], ROOT, process.env, 'inherit')

const origin = `http://localhost:${webPort}`
const serverPort = await freePort()
mkdirSync(join(DATA, 'repos'), { recursive: true })
const env = {
  PATH: process.env.PATH ?? '',
  HOME: process.env.HOME ?? '',
  NODE_ENV: 'development',
  HOST: '127.0.0.1',
  PORT: String(serverPort),
  TABTAB_ORIGIN: origin,
  TABTAB_RP_ID: 'localhost',
  TABTAB_DATA_DIR: DATA,
  TABTAB_DB_FILE: join(DATA, 'tabtab.db'),
  TABTAB_JOBS: 'off',
  TABTAB_LOG_LEVEL: 'warn',
  TABTAB_GIT_ROOT: join(DATA, 'repos'),
  TABTAB_GIT_EXECUTOR: 'fake',
  ...(devLogin ? { TABTAB_DEV_LOGIN: '1' } : {}),
}
const cli = (cmd) => run('node', ['dist/cli.js', cmd], SERVER_DIR, env, ['ignore', 'pipe', 'pipe'])

const firstRun = !existsSync(join(DATA, 'tabtab.db'))
cli('migrate')
if (firstRun) {
  console.log('[dev:http] ilk çalıştırma: demo verisi yükleniyor...')
  console.log(cli('demo-seed'))
}

const server = spawn('node', ['dist/main.js'], { cwd: SERVER_DIR, env, stdio: ['ignore', 'inherit', 'inherit'] })
let vite = null
let stopping = false
const stop = (code = 0) => {
  if (stopping) return
  stopping = true
  vite?.kill('SIGTERM')
  server.kill('SIGTERM')
  setTimeout(() => process.exit(code), 500).unref()
}
server.on('exit', (c) => {
  if (!stopping) {
    console.error(`[dev:http] sunucu çıktı (${c})`)
    stop(1)
  }
})
process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))

const end = Date.now() + 30_000
for (;;) {
  try {
    if ((await fetch(`http://127.0.0.1:${serverPort}/healthz`)).ok) break
  } catch {
    /* henüz dinlemiyor */
  }
  if (Date.now() > end || server.exitCode !== null) {
    console.error('[dev:http] sunucu hazır olmadı')
    stop(1)
    break
  }
  await new Promise((r) => setTimeout(r, 200))
}

console.log('')
console.log(`[dev:http] sunucu  : http://127.0.0.1:${serverPort} (yalnız bu makine)`)
console.log(`[dev:http] arayüz  : ${origin}`)
if (devLogin) {
  console.log(`[dev:http] dev-login: ${origin}/dev/login adresini aç (parolasız CEO oturumu; yalnız yerel geliştirme)`)
  console.log('[dev:http] not: dev-login yer tutucu bir süper admin kaydı açar; gerçek parola için: node apps/server/dist/cli.js reset-password (host)')
} else {
  console.log(`[dev:http] giriş   : ${origin}  (ilk çalıştırmada kurulum sihirbazı süper admin kullanıcı adı + parola ve kurulum kodu (.dev-data/setup-code.txt) ister; sonra /giris)`)
  console.log('[dev:http] parolasız hızlı giriş için: npm run dev:http -- --dev-login')
}
console.log('')

vite = spawn('npx', ['vite', '--port', String(webPort), '--strictPort', '--host', 'localhost'], {
  cwd: join(ROOT, 'apps/web'),
  env: { ...process.env, VITE_DATA_SOURCE: 'http', TABTAB_DEV_API: `http://127.0.0.1:${serverPort}` },
  stdio: 'inherit',
})
vite.on('exit', (c) => stop(c ?? 0))

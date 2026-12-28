// Yük testi ortak kodu: yalıtım (AC-15), istatistik, çıkış kodları, HTTP istemcisi. Yalnız Node yerleşikleri.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { createServer } from 'node:net'
import http from 'node:http'
import { fileURLToPath } from 'node:url'

export const HERE = dirname(fileURLToPath(import.meta.url))
export const REPO = resolve(HERE, '..', '..')
export const THRESHOLDS = JSON.parse(readFileSync(join(HERE, 'thresholds.json'), 'utf8'))

export const EXIT = Object.freeze({ PASS: 0, THRESHOLD: 1, INVALID: 2 })

/** Çocuk ortamına girebilecek TÜM anahtarlar (boş izin listesinden kurulur; hiçbiri `process.env`'den kopyalanmaz). */
export const CHILD_ENV_KEYS = Object.freeze([
  'NODE_ENV', 'HOST', 'PORT', 'TABTAB_ORIGIN', 'TABTAB_RP_ID', 'TABTAB_LOG_LEVEL', 'TABTAB_JOBS', 'TABTAB_DIGEST', 'TABTAB_GIT_EXECUTOR',
  'TABTAB_DEV_LOGIN', 'TABTAB_CEO_RATE_PER_MIN',
  'TABTAB_DATA_DIR', 'TABTAB_DB_FILE', 'TABTAB_FILES_DIR', 'TABTAB_TRANSFER_DIR', 'TABTAB_ANCHOR_SPOOL_DIR', 'TABTAB_ANCHORS_DIR', 'TABTAB_BACKUP_DIR',
  'TABTAB_BACKUP_RECIPIENTS', 'TABTAB_GIT_ROOT', 'HOME', 'TMPDIR',
])
/** Değeri sandbox içinde olması zorunlu dizin/dosya anahtarları. */
export const PATH_KEYS = Object.freeze([
  'TABTAB_DATA_DIR', 'TABTAB_DB_FILE', 'TABTAB_FILES_DIR', 'TABTAB_TRANSFER_DIR', 'TABTAB_ANCHOR_SPOOL_DIR', 'TABTAB_ANCHORS_DIR', 'TABTAB_BACKUP_DIR',
  'TABTAB_BACKUP_RECIPIENTS', 'TABTAB_GIT_ROOT', 'HOME', 'TMPDIR',
])

export class IsolationError extends Error {}

/** En yakın var olan atanın realpath'i + kalan bölüm (henüz yaratılmamış dosyalar için). */
function realish(p) {
  const abs = resolve(p)
  const rest = []
  let cur = abs
  while (!existsSync(cur)) {
    rest.unshift(basename(cur))
    const up = dirname(cur)
    if (up === cur) break
    cur = up
  }
  return join(realpathSync(cur), ...rest)
}

/** `path` sandbox kökünün (realpath) içinde değilse reddeder. */
export function assertInside(root, path) {
  const r = realpathSync(root)
  const p = realish(path)
  if (p !== r && !p.startsWith(r + sep)) throw new IsolationError(`yalıtım: ${path} geçici kökün (${r}) dışında`)
  return p
}

/** `mkdtemp` + `realpath`; dönen kök altında tüm dizinler yaratılır. */
export function makeSandbox() {
  const root = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), 'tabtab-load-')))
  const dirs = {}
  for (const n of ['data', 'files', 'transfer', 'anchor-spool', 'anchors', 'backups', 'repos', 'home', 'tmp']) {
    dirs[n] = join(root, n)
    mkdirSync(dirs[n])
  }
  return { root, dirs }
}

/** Çocuk ortamı: boş listeden, yalnız burada sayılanlarla. `overrides` yalnız test içindir (yine de sandbox denetiminden geçer). */
export function buildChildEnv({ root, port, overrides = {} }) {
  const d = (n) => join(root, n)
  const env = {
    NODE_ENV: 'development',
    HOST: '127.0.0.1',
    PORT: String(port),
    TABTAB_ORIGIN: `http://localhost:${port}`,
    TABTAB_RP_ID: 'localhost',
    TABTAB_LOG_LEVEL: 'warn',
    TABTAB_JOBS: 'off',
    TABTAB_DIGEST: 'off',
    TABTAB_GIT_EXECUTOR: 'fake',
    TABTAB_DEV_LOGIN: '1',
    TABTAB_CEO_RATE_PER_MIN: '100000',
    TABTAB_DATA_DIR: d('data'),
    TABTAB_DB_FILE: join(d('data'), 'tabtab.db'),
    TABTAB_FILES_DIR: d('files'),
    TABTAB_TRANSFER_DIR: d('transfer'),
    TABTAB_ANCHOR_SPOOL_DIR: d('anchor-spool'),
    TABTAB_ANCHORS_DIR: d('anchors'),
    TABTAB_BACKUP_DIR: d('backups'),
    TABTAB_BACKUP_RECIPIENTS: join(d('backups'), 'backup.pub'),
    TABTAB_GIT_ROOT: d('repos'),
    HOME: d('home'),
    TMPDIR: d('tmp'),
    ...overrides,
  }
  for (const k of Object.keys(env)) if (!CHILD_ENV_KEYS.includes(k)) throw new IsolationError(`yalıtım: izin listesinde olmayan anahtar ${k}`)
  for (const k of PATH_KEYS) assertInside(root, env[k])
  if (env.HOST !== '127.0.0.1') throw new IsolationError('yalıtım: HOST 127.0.0.1 olmalı')
  return env
}

/** Port 0 yerine: config.ts PORT >= 1 ister; bağla-bırak ile boş port seçilir. */
export function freePort() {
  return new Promise((res, rej) => {
    const s = createServer()
    s.once('error', rej)
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => res(port))
    })
  })
}

export function pct(arr, p) {
  if (!arr.length) return NaN
  const s = [...arr].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(s.length * p) - 1))]
}

/** Her ölçüm satırı {key, p95}; eşik anahtarı thresholds.json'dan. Eşik yoksa yalnız raporlanır. */
export function evaluate(rows, thresholds = THRESHOLDS) {
  return rows.map((r) => {
    const limit = r.threshold === undefined ? undefined : thresholds.p95Ms[r.threshold]
    return { ...r, limit, pass: limit === undefined ? null : Number.isFinite(r.p95) && r.p95 <= limit }
  })
}

/** Karma koşunun yazma işlemleri (spec 0031): p95 satırı. */
export function writeP95(per) {
  return ['question_create', 'question_answer', 'issue_comment'].map((n) => `${n} ${per[n]?.p95.toFixed(1) ?? '-'} ms`).join(', ')
}

/** 2 geçersiz koşu (yük çekirdek başına eşiği aştı); 1 eşik aşıldı ya da karma koşuda 5xx (`codes`); 0 geçti. */
export function exitCode({ rows, loadPerCore, codes = {}, thresholds = THRESHOLDS }) {
  if (loadPerCore > thresholds.maxLoadPerCore) return EXIT.INVALID
  const ev = Array.isArray(rows) ? rows : []
  if (ev.some((r) => r.pass === false) || Object.keys(codes).some((c) => Number(c) >= 500)) return EXIT.THRESHOLD
  return EXIT.PASS
}

export function cleanup(root) {
  try {
    if (root) rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  } catch {
    /* ölü çocuk dosyaları yüzünden başarısız olabilir; bir sonraki mkdtemp başka dizin açar */
  }
}

// ---- HTTP (keep-alive, 127.0.0.1) ----
const agent = new http.Agent({ keepAlive: true, maxSockets: 256 })
export function request(port, method, path, { cookie, csrf, body, headers = {} } = {}) {
  return new Promise((resolveReq) => {
    const t0 = performance.now()
    const data = body === undefined ? undefined : JSON.stringify(body)
    const h = { ...headers }
    if (cookie) h.cookie = cookie
    if (method !== 'GET') {
      h.origin = `http://localhost:${port}`
      if (csrf) h['x-csrf-token'] = csrf
    }
    if (data) {
      h['content-type'] = 'application/json'
      h['content-length'] = Buffer.byteLength(data)
    }
    const r = http.request({ host: '127.0.0.1', port, method, path, agent, headers: h }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        const buf = Buffer.concat(chunks)
        resolveReq({ status: res.statusCode, ms: performance.now() - t0, bytes: buf.length, headers: res.headers, text: () => buf.toString() })
      })
    })
    r.on('error', (e) => resolveReq({ status: 0, ms: performance.now() - t0, bytes: 0, headers: {}, err: e.code || e.message, text: () => '' }))
    if (data) r.write(data)
    r.end()
  })
}

export async function devLogin(port) {
  const r = await request(port, 'POST', '/dev/login')
  if (r.status !== 200 && r.status !== 201) throw new Error(`dev login ${r.status} ${r.text().slice(0, 200)}`)
  const cookie = [].concat(r.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]).join('; ')
  return { cookie, csrf: JSON.parse(r.text()).csrfToken }
}

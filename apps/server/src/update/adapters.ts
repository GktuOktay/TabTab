import { execFile } from 'node:child_process'
import { chmodSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { assertOutsideTx } from '../db/async.js'
import { cosignVerifyArgs } from './policy.js'
import { VerifyRejected, type Current, type UpdateRunRecord, type UpdaterPorts } from './updater.js'

// Gerçek bağdaştırıcılar (host'ta CEO kullanıcısıyla çalışır). Her dış komut `Exec` arkasındadır: testler sahte `cosign` ve
// `docker` ikilileriyle (PATH) ya da doğrudan sahte `Exec` ile sürer; gerçek kayıt defterine hiçbir test gitmez.

export interface ExecResult {
  code: number
  stdout: string
  stderr: string
}
export type Exec = (cmd: string, args: string[], o?: { env?: Record<string, string>; input?: string; timeoutMs?: number }) => Promise<ExecResult>

export const realExec: Exec = (cmd, args, o = {}) =>
  new Promise((ok) => {
    assertOutsideTx('update-exec')
    const child = execFile(cmd, args, { env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...(process.env.DOCKER_HOST ? { DOCKER_HOST: process.env.DOCKER_HOST } : {}), ...(o.env ?? {}) }, timeout: o.timeoutMs ?? 600_000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : 127) : 0
      ok({ code, stdout: String(stdout), stderr: String(stderr) })
    })
    if (o.input !== undefined) child.stdin?.end(o.input)
  })

const CLI = ['apps/server/dist/cli.js']

export interface HostOptions {
  /** release.env (TABTAB_REPO, TABTAB_IMAGE, TABTAB_VERSION). */
  releaseEnv: string
  composeFile: string
  exec?: Exec
  /** Sağlık betiği ve CLI için konteyner içi servis adı. */
  service?: string
}

export function parseEnvFile(text: string): Map<string, string> {
  const m = new Map<string, string>()
  for (const line of text.split('\n')) {
    const t = line.trim()
    if (!t || t.startsWith('#')) continue
    const i = t.indexOf('=')
    if (i > 0) m.set(t.slice(0, i), t.slice(i + 1).replace(/^["']|["']$/g, ''))
  }
  return m
}

/** `release.env` içinde yalnız verilen anahtarları değiştirir (öteki satırlar ve yorumlar korunur); önceki dosya `.prev` olarak kalır. */
export function rewriteEnvFile(path: string, set: Record<string, string>): void {
  const old = readFileSync(path, 'utf8')
  const seen = new Set<string>()
  const out = old.split('\n').map((l) => {
    const k = l.split('=')[0]!.trim()
    if (k in set && !l.trim().startsWith('#')) {
      seen.add(k)
      return `${k}=${set[k]}`
    }
    return l
  })
  for (const [k, v] of Object.entries(set)) if (!seen.has(k)) out.push(`${k}=${v}`)
  writeFileSync(`${path}.prev`, old, { mode: 0o600 })
  writeFileSync(`${path}.tmp`, out.join('\n'), { mode: 0o600 })
  renameSync(`${path}.tmp`, path)
  chmodSync(path, 0o600)
}

const HEALTH_JS = "Promise.all([fetch('http://127.0.0.1:3000/readyz'),fetch('http://127.0.0.1:3000/version')]).then(async([r,v])=>{console.log(JSON.stringify({ready:r.status,version:(await v.json()).version}))},e=>{console.log(JSON.stringify({error:String(e)}))})"

export class HostPorts implements UpdaterPorts {
  private readonly exec: Exec
  private readonly svc: string

  constructor(
    private readonly o: HostOptions,
    private readonly repo: string,
    private readonly clock: { now(): string; sleep(ms: number): Promise<void> } = { now: () => new Date().toISOString(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) },
  ) {
    this.exec = o.exec ?? realExec
    this.svc = o.service ?? 'tabtab'
  }

  private compose(args: string[], extra: { env?: Record<string, string>; input?: string } = {}): Promise<ExecResult> {
    return this.exec('docker', ['compose', '--project-name', 'tabtab', '--env-file', this.o.releaseEnv, '-f', this.o.composeFile, ...args], extra)
  }
  private must(what: string, x: ExecResult): ExecResult {
    if (x.code !== 0) throw new Error(`${what} başarısız (kod ${x.code}): ${(x.stderr || x.stdout).trim().slice(0, 300)}`)
    return x
  }
  private cli(args: string[], input?: string): Promise<ExecResult> {
    return this.compose(['exec', '-T', this.svc, 'node', ...CLI, ...args], input !== undefined ? { input } : {})
  }

  now(): string {
    return this.clock.now()
  }
  sleep(ms: number): Promise<void> {
    return this.clock.sleep(ms)
  }

  async verify(image: string): Promise<void> {
    const r = await this.exec('cosign', cosignVerifyArgs(image, this.repo))
    if (r.code !== 0) throw new VerifyRejected(`cosign verify reddetti (kod ${r.code}): ${(r.stderr || r.stdout).trim().slice(0, 200)}`)
  }

  current(): Promise<Current> {
    const env = parseEnvFile(readFileSync(this.o.releaseEnv, 'utf8'))
    return Promise.resolve({ image: env.get('TABTAB_IMAGE') ?? '', version: env.get('TABTAB_VERSION') ?? 'unknown' })
  }

  async setMaintenance(on: boolean): Promise<void> {
    this.must('bakım kipi', await this.cli(['maintenance', on ? 'on' : 'off']))
  }

  async backup(): Promise<{ encrypted: string; snapshot: string }> {
    const b = this.must('şifreli yedek', await this.cli(['backup']))
    const m = /backup ok: (\S+)/.exec(b.stdout + b.stderr)
    if (!m) throw new Error('yedek dosyası çıktıdan okunamadı')
    const s = this.must('geri dönüş anlık görüntüsü', await this.cli(['snapshot']))
    const snap = s.stdout.trim().split('\n').pop() ?? ''
    if (!/^\/backups\/pre-update-[0-9T]+\.db$/.test(snap)) throw new Error('anlık görüntü yolu geçersiz')
    return { encrypted: m[1]!, snapshot: snap }
  }

  async pull(image: string): Promise<void> {
    this.must('docker pull', await this.exec('docker', ['pull', image]))
  }

  async migrate(image: string): Promise<void> {
    this.must('migration', await this.compose(['run', '--rm', '--no-deps', '-T', this.svc, 'node', ...CLI, 'migrate'], { env: { TABTAB_IMAGE: image } }))
  }

  async start(image: string, version: string): Promise<void> {
    rewriteEnvFile(this.o.releaseEnv, { TABTAB_IMAGE: image, TABTAB_VERSION: version })
    this.must('compose up', await this.compose(['up', '-d', '--wait', '--remove-orphans', this.svc]))
  }

  async health(expectedVersion: string): Promise<{ ok: boolean; detail?: string }> {
    const r = await this.compose(['exec', '-T', this.svc, 'node', '-e', HEALTH_JS])
    if (r.code !== 0) return { ok: false, detail: `exec kod ${r.code}` }
    try {
      const j = JSON.parse(r.stdout.trim().split('\n').pop() ?? '{}') as { ready?: number; version?: string; error?: string }
      if (j.error) return { ok: false, detail: j.error.slice(0, 200) }
      if (j.ready !== 200) return { ok: false, detail: `readyz ${j.ready}` }
      if (j.version !== expectedVersion) return { ok: false, detail: `sürüm ${j.version} != ${expectedVersion}` }
      return { ok: true }
    } catch {
      return { ok: false, detail: 'sağlık çıktısı okunamadı' }
    }
  }

  async restore(oldImage: string, snapshot: string): Promise<void> {
    this.must('uygulamayı durdur', await this.compose(['stop', this.svc]))
    // Bakım kipinde yazma yoktu; yedek sonrası yalnız başarısız denemenin kayıtları kaybolabilir (--accept-loss).
    this.must('geri yükleme', await this.compose(['run', '--rm', '--no-deps', '-T', this.svc, 'node', ...CLI, 'restore', snapshot, '--accept-loss'], { env: { TABTAB_IMAGE: oldImage } }))
  }

  async dropSnapshot(snapshot: string): Promise<void> {
    this.must('anlık görüntüyü sil', await this.compose(['exec', '-T', this.svc, 'rm', '-f', snapshot]))
  }

  async record(run: UpdateRunRecord): Promise<void> {
    this.must('güncelleme kaydı', await this.cli(['update-record'], JSON.stringify({ ...run, steps: run.steps.map((s) => ({ name: s.name, ok: s.ok, ...(s.detail ? { detail: s.detail } : {}) })) })))
  }
}

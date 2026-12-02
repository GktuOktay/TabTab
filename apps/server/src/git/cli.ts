import { execFile, spawn } from 'node:child_process'
import { appendFileSync, lstatSync, readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import type { GitExecutor, GitReader, GitRun, GitRunResult, RawBranch, RawCommit } from './ports.js'

// `git` CLI bağdaştırıcıları. Her çağrı dizi argümanlı `execFile` (kabuk yok); ref adları servis katmanında `GitRef` ile
// doğrulanmıştır ve `--` ayırıcısı + `-` ile başlama yasağı ikinci katmandır.

const TIMEOUT_MS = 60_000
const MAX_BUFFER = 8 * 1024 * 1024

/** TabTab'ın kullandığı taşıma protokolleri (yerel yol, https, ssh); geri kalanı (`ext::`, `fd::`, `git://`) kapalı (S-10). */
const PROTOCOLS = ['file', 'https', 'ssh'] as const

/** Depo yapılandırmasının komut çalıştırabildiği ama `-c` ile ezilebilen anahtarlar (S-02, S-10). */
const HARDENING: readonly string[] = [
  'core.fsmonitor=false',
  'core.hooksPath=/dev/null',
  'core.sshCommand=ssh',
  'protocol.allow=never',
  ...PROTOCOLS.map((p) => `protocol.${p}.allow=always`),
  'credential.helper=',
  'core.askPass=',
  'commit.gpgSign=false',
  'tag.gpgSign=false',
  'core.attributesFile=/dev/null',
]

/** Her git çağrısının ortak öneki (S-02, S-10): depo yapılandırmasındaki hook, ssh/askpass/credential komutu, imza programı, fsmonitor ve yabancı protokoller etkisiz kalır. */
export const gitArgs = (repoPath: string, args: string[]): string[] => ['-c', `safe.directory=${repoPath}`, ...HARDENING.flatMap((h) => ['-c', h]), '-C', repoPath, ...args]

export const gitEnv = (): Record<string, string> => ({ PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '/nonexistent', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C', GIT_COMMITTER_NAME: process.env.GIT_COMMITTER_NAME ?? 'TabTab', GIT_COMMITTER_EMAIL: process.env.GIT_COMMITTER_EMAIL ?? 'tabtab@localhost', GIT_AUTHOR_NAME: process.env.GIT_AUTHOR_NAME ?? 'TabTab', GIT_AUTHOR_EMAIL: process.env.GIT_AUTHOR_EMAIL ?? 'tabtab@localhost' })

function git(repoPath: string, args: string[], bin = 'git'): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((ok) => {
    execFile(bin, gitArgs(repoPath, args), { timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER, env: gitEnv() }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code) : 1) : 0
      ok({ code, stdout: String(stdout), stderr: String(stderr) })
    })
  })
}

/** Ham bayt çıktılı çağrı (blob okuma, hash için); stdin isteğe bağlı. Aynı önek ve ortam. */
export function gitBytes(repoPath: string, args: string[], bin = 'git', input?: Buffer, maxBuffer = MAX_BUFFER): Promise<{ code: number; stdout: Buffer }> {
  return new Promise((ok) => {
    const child = spawn(bin, gitArgs(repoPath, args), { env: gitEnv(), stdio: ['pipe', 'pipe', 'ignore'] })
    const chunks: Buffer[] = []
    let size = 0
    let over = false
    const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS)
    child.stdout.on('data', (c: Buffer) => {
      size += c.length
      if (size > maxBuffer) {
        over = true
        child.kill('SIGKILL')
        return
      }
      chunks.push(c)
    })
    child.on('error', () => {
      clearTimeout(timer)
      ok({ code: 1, stdout: Buffer.alloc(0) })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      ok({ code: over ? 1 : (code ?? 1), stdout: Buffer.concat(chunks) })
    })
    child.stdin.on('error', () => undefined)
    child.stdin.end(input)
  })
}

const clip = (s: string): string => (s.length > 2000 ? `${s.slice(0, 2000)}…` : s)

/** Yerel klonu okur: `for-each-ref` ve `log`. Ağ erişimi (fetch/pull) yoktur; klonu güncel tutmak CEO'nun/ajanın işidir. */
export class GitCliReader implements GitReader {
  constructor(readonly bin = 'git') {}

  async branches(repoPath: string): Promise<RawBranch[]> {
    const r = await git(repoPath, ['for-each-ref', '--format=%(refname:short)%09%(objectname)', 'refs/heads'], this.bin)
    if (r.code !== 0) throw new Error(`git for-each-ref başarısız: ${clip(r.stderr)}`)
    return r.stdout
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [name, headSha] = l.split('\t')
        return { name: name!, headSha: headSha! }
      })
  }

  async log(repoPath: string, opts: { limit: number }): Promise<RawCommit[]> {
    const fmt = '%H%x1f%an%x1f%aI%x1f%s%x1f%b%x1f%S%x1e'
    const r = await git(repoPath, ['log', '--all', '--source', `-n${Math.max(1, Math.min(opts.limit, 2000))}`, `--format=${fmt}`], this.bin)
    if (r.code !== 0) throw new Error(`git log başarısız: ${clip(r.stderr)}`)
    return r.stdout
      .split('\x1e')
      .map((c) => c.replace(/^\n+/, ''))
      .filter((c) => c.length > 0)
      .map((c) => {
        const [sha, author, at, subject, body, src] = c.split('\x1f')
        return { sha: sha!, author: author!, authoredAt: new Date(at!).toISOString(), subject: subject!, body: (body ?? '').trim().slice(0, 2000), branch: src ? src.replace(/^refs\/heads\//, '') : null }
      })
  }

  async range(repoPath: string, from: string, to: string, opts: { limit: number }): Promise<RawCommit[]> {
    // Ref adlarını önce doğrularız (varlık + commit); aralık `a..b` tek argüman, `--` ile yol ayrılır.
    for (const ref of [from, to]) {
      const v = await git(repoPath, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], this.bin)
      if (v.code !== 0) throw new Error(`ref bulunamadı: ${ref}`)
    }
    const fmt = '%H%x1f%an%x1f%aI%x1f%s%x1f%b%x1e'
    const r = await git(repoPath, ['log', `-n${Math.max(1, Math.min(opts.limit, 2000))}`, `--format=${fmt}`, `${from}..${to}`, '--'], this.bin)
    if (r.code !== 0) throw new Error(`git log başarısız: ${clip(r.stderr)}`)
    return r.stdout
      .split('\x1e')
      .map((c) => c.replace(/^\n+/, ''))
      .filter((c) => c.length > 0)
      .map((c) => {
        const [sha, author, at, subject, body] = c.split('\x1f')
        return { sha: sha!, author: author!, authoredAt: new Date(at!).toISOString(), subject: subject!, body: (body ?? '').trim().slice(0, 2000), branch: null }
      })
  }
}

/** S-10: depo-yerel yapılandırma ya da attributes `-c` ile ezilemeyen bir komut sürücüsü tanımlıyor; yürütücü hiçbir şey başlatmaz. */
export class UnsafeRepoConfigError extends Error {
  readonly code = 'unsafe_repo_config'
  constructor(readonly findings: string[]) {
    super(`unsafe_repo_config: ${findings.join(', ').slice(0, 500)}`)
    this.name = 'UnsafeRepoConfigError'
  }
}

/** Anahtar adları git'in `--list` çıktısındaki gibi küçük harfe indirilerek eşlenir (alt bölüm adı korunur ama burada önemsiz). */
const UNSAFE_KEYS: readonly RegExp[] = [/^filter\./, /^merge\..+\.driver$/, /^include\./, /^includeif\./, /^gpg\.(.+\.)?program$/, /^remote\..+\.(receivepack|uploadpack)$/, /^core\.gitproxy$/]
const ATTR_DRIVER = /(^|\s)(filter|merge)=/
const MAX_ATTR_BYTES = 256 * 1024

const attrFindings = (where: string, text: string): string[] =>
  text
    .split('\n')
    .map((l) => l.trim())
    .some((l) => !l.startsWith('#') && ATTR_DRIVER.test(l))
    ? [`attributes:${where}`]
    : []

/** Yerel (ve worktree) yapılandırma + çalışma ağacı / `info/attributes` / ilgili dalların `.gitattributes` dosyaları. Okunamazsa reddeder (fail closed). */
export async function unsafeRepoFindings(repoPath: string, refs: string[], bin = 'git'): Promise<string[]> {
  const found: string[] = []
  const cfg = await gitBytes(repoPath, ['config', '--list', '--show-origin', '--show-scope', '-z'], bin)
  if (cfg.code !== 0) return ['config_unreadable']
  const rec = cfg.stdout.toString('utf8').split('\0')
  for (let i = 0; i + 2 < rec.length; i += 3) {
    const scope = rec[i]!
    if (scope !== 'local' && scope !== 'worktree') continue
    const kv = rec[i + 2]!
    const nl = kv.indexOf('\n')
    const key = (nl < 0 ? kv : kv.slice(0, nl)).toLowerCase()
    const value = nl < 0 ? '' : kv.slice(nl + 1)
    if (UNSAFE_KEYS.some((re) => re.test(key))) found.push(key)
    else if (/ext::/i.test(key) || /^\s*ext::/i.test(value)) found.push(`${key}=ext::`)
  }
  // Çalışma ağacındaki (izlenen + izlenmeyen) `.gitattributes` dosyaları; symlink ve büyük dosya okunmaz, reddedilir.
  const ls = await gitBytes(repoPath, ['ls-files', '-z', '--cached', '--others', '--', ':(glob)**/.gitattributes'], bin)
  if (ls.code !== 0) return [...found, 'attributes_unreadable']
  const files = new Set(ls.stdout.toString('utf8').split('\0').filter(Boolean))
  const info = await gitBytes(repoPath, ['rev-parse', '--git-path', 'info/attributes'], bin)
  const infoPath = info.stdout.toString('utf8').trim()
  for (const [where, full] of [...[...files].map((f) => [f, join(repoPath, f)] as const), ...(info.code === 0 && infoPath ? [['info/attributes', isAbsolute(infoPath) ? infoPath : join(repoPath, infoPath)] as const] : [])]) {
    let st
    try {
      st = lstatSync(full)
    } catch {
      continue // silinmiş izlenen dosya / info/attributes yok
    }
    if (!st.isFile() || st.size > MAX_ATTR_BYTES) {
      found.push(`attributes:${where}:unreadable`)
      continue
    }
    found.push(...attrFindings(where, readFileSync(full, 'utf8')))
  }
  // Merge/tag'in dokunacağı dalların ağacındaki `.gitattributes` (checkout sonrası etkin olur).
  for (const ref of refs) {
    const t = await gitBytes(repoPath, ['ls-tree', '-r', '-z', '--name-only', '--end-of-options', `${ref}^{tree}`], bin)
    if (t.code !== 0) continue // ref yoksa asıl komut zaten başarısız olur
    for (const path of t.stdout.toString('utf8').split('\0')) {
      if (path !== '.gitattributes' && !path.endsWith('/.gitattributes')) continue
      const b = await gitBytes(repoPath, ['cat-file', 'blob', `${ref}:${path}`], bin, undefined, MAX_ATTR_BYTES)
      if (b.code !== 0) found.push(`attributes:${ref}:${path}:unreadable`)
      else found.push(...attrFindings(`${ref}:${path}`, b.stdout.toString('utf8')))
    }
  }
  return found
}

/** Gerçek yürütücü: push / merge / tag. Deploy bu sürümde yapılandırılmamıştır ve açıkça başarısız olur (spec-0004 §4.5). */
export class GitCliExecutor implements GitExecutor {
  constructor(private readonly bin = 'git') {}

  async run(a: GitRun): Promise<GitRunResult> {
    const p = a.params
    const out = (r: { code: number; stdout: string; stderr: string }): GitRunResult => ({ ok: r.code === 0, output: clip((r.stdout + r.stderr).trim()) })
    if (a.kind !== 'deploy') {
      const refs = a.kind === 'merge' ? [p.into!, p.from!] : a.kind === 'tag' ? [p.ref ?? 'HEAD'] : [`refs/heads/${p.branch}`]
      const findings = await unsafeRepoFindings(a.repoPath, refs, this.bin)
      if (findings.length > 0) throw new UnsafeRepoConfigError(findings)
    }
    switch (a.kind) {
      case 'push':
        return out(await git(a.repoPath, ['push', '--receive-pack=git-receive-pack', 'origin', '--', `refs/heads/${p.branch}`], this.bin))
      case 'tag': {
        const args = ['tag', '-a', p.tag!, '-m', `TabTab ${a.actionId}`]
        if (p.ref) args.push(p.ref)
        return out(await git(a.repoPath, args, this.bin))
      }
      case 'merge': {
        const co = await git(a.repoPath, ['checkout', p.into!], this.bin)
        if (co.code !== 0) return out(co)
        const m = await git(a.repoPath, ['merge', '--no-ff', '--no-edit', p.from!], this.bin)
        if (m.code !== 0) await git(a.repoPath, ['merge', '--abort'], this.bin)
        return out(m)
      }
      case 'deploy':
        return { ok: false, output: 'deploy_not_configured: bu kurulumda proje dağıtım kancası tanımlı değil' }
    }
  }
}

/** Yalnız geliştirme/test (`TABTAB_GIT_EXECUTOR=fake`, üretimde yasak): hiçbir şey yürütmez, çağrıyı JSON satırı olarak ekler. */
export class FakeGitExecutor implements GitExecutor {
  readonly calls: GitRun[] = []
  constructor(private readonly logFile?: string) {}
  run(a: GitRun): Promise<GitRunResult> {
    this.calls.push(a)
    if (this.logFile) appendFileSync(this.logFile, `${JSON.stringify({ actionId: a.actionId, kind: a.kind, params: a.params })}\n`)
    return Promise.resolve({ ok: true, output: `fake: ${a.kind} yürütüldü` })
  }
}

export const fakeLogPath = (dataDir: string): string => join(dataDir, 'git-fake-executor.log')

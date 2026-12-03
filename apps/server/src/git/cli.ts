import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, lstatSync, readFileSync, realpathSync } from 'node:fs'
import { isIP } from 'node:net'
import { hostname, networkInterfaces } from 'node:os'
import { isAbsolute, join } from 'node:path'
import type { GitExecutor, GitReader, GitRun, GitRunResult, RawBranch, RawCommit } from './ports.js'

// `git` CLI bağdaştırıcıları. Her çağrı dizi argümanlı `execFile` (kabuk yok); ref adları servis katmanında `GitRef` ile
// doğrulanmıştır ve `--` ayırıcısı + `-` ile başlama yasağı ikinci katmandır.

const TIMEOUT_MS = 60_000
const MAX_BUFFER = 8 * 1024 * 1024

/** TabTab'ın kullandığı taşıma protokolleri (https, ssh); geri kalanı kapalı (S-10). Yerel yol / `file://` S-14'ten beri kapalı. */
const PROTOCOLS = ['https', 'ssh'] as const
/** Açıkça kapatılanlar: depo-yerel `protocol.<ad>.allow` genel `protocol.allow`'u yenerdi (S-13); izin listesi bunu reddeder, bu ikinci katman. */
const CLOSED_PROTOCOLS = ['ext', 'file', 'fd', 'git', 'http', 'ftp', 'ftps'] as const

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
  ...CLOSED_PROTOCOLS.map((p) => `protocol.${p}.allow=never`),
  'push.recurseSubmodules=no', // S-16
  'submodule.recurse=false', // S-16
  'log.showSignature=false', // S-17
  'gpg.program=false', // S-17
  'gpg.ssh.program=false',
  'gpg.x509.program=false',
  'diff.external=',
]

/** Her git çağrısının ortak öneki (S-02, S-10): depo yapılandırmasındaki hook, ssh/askpass/credential komutu, imza programı, fsmonitor ve yabancı protokoller etkisiz kalır. */
export const gitArgs = (repoPath: string, args: string[]): string[] => ['-c', `safe.directory=${repoPath}`, ...HARDENING.flatMap((h) => ['-c', h]), '-C', repoPath, ...args]

export const gitEnv = (): Record<string, string> => ({ PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '/nonexistent', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C', GIT_COMMITTER_NAME: process.env.GIT_COMMITTER_NAME ?? 'TabTab', GIT_COMMITTER_EMAIL: process.env.GIT_COMMITTER_EMAIL ?? 'tabtab@localhost', GIT_AUTHOR_NAME: process.env.GIT_AUTHOR_NAME ?? 'TabTab', GIT_AUTHOR_EMAIL: process.env.GIT_AUTHOR_EMAIL ?? 'tabtab@localhost' })

function gitRaw(repoPath: string, args: string[], bin = 'git'): Promise<{ code: number; stdout: string; stderr: string }> {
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

const git = gitRaw

/** Yerel klonu okur: `for-each-ref` ve `log`. Ağ erişimi (fetch/pull) yoktur; klonu güncel tutmak CEO'nun/ajanın işidir. */
export class GitCliReader implements GitReader {
  constructor(readonly bin = 'git') {}

  async branches(repoPath: string): Promise<RawBranch[]> {
    await assertRepoConfig(repoPath, this.bin) // S-17: okuyucu da izin listesini uygular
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
    await assertRepoConfig(repoPath, this.bin) // S-17: okuyucu da izin listesini uygular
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
    await assertRepoConfig(repoPath, this.bin) // S-17: okuyucu da izin listesini uygular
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

/**
 * S-13..S-17: depo-yerel (local/worktree) yapılandırma için İZİN LİSTESİ; başka her anahtar depoyu reddettirir (fail closed).
 * Anahtarlar `--list` çıktısındaki gibi: bölüm ve ad küçük harf, alt bölüm olduğu gibi. TabTab'ın kendisi depo yapılandırmasına
 * hiçbir şey yazmaz; liste `git init`/`git clone`'un yazdıkları + origin + dal izleme anahtarlarıdır.
 */
const ALLOWED_KEYS: ReadonlySet<string> = new Set(['core.repositoryformatversion', 'core.bare', 'core.filemode', 'core.ignorecase', 'core.precomposeunicode', 'core.logallrefupdates', 'remote.origin.url', 'remote.origin.fetch'])
const ALLOWED_BRANCH = /^branch\..+\.(remote|merge)$/

/** Origin yalnız `https://`, `ssh://` ya da scp benzeri `[kullanıcı@]host:yol` olabilir; yerel yol, `file://`, `ext::` vb. yok (S-13, S-14). */
export function isAllowedOriginUrl(u: string): boolean {
  if (u.length === 0 || u.length > 2048 || /[\s\0]/.test(u)) return false
  if (/^(https|ssh):\/\//.test(u)) {
    let p: URL
    try {
      p = new URL(u)
    } catch {
      return false
    }
    let user: string
    try {
      user = decodeURIComponent(p.username)
    } catch {
      return false
    }
    // S-21: `-` ile başlayan kullanıcı adı ssh'a seçenek olarak geçebilir (`ssh://-oProxyCommand=x@h/r`).
    if (p.username.startsWith('-') || user.startsWith('-')) return false
    return (p.protocol === 'https:' || p.protocol === 'ssh:') && p.hostname !== '' && !p.hostname.startsWith('-') && !isOwnHost(p.hostname) && p.pathname.length > 1
  }
  // scp benzeri: host'ta `/` ya da `:` yok; yol `:` ile başlamaz (`ext::`, `fd::`, `<x>::` transport sözdizimi dışlanır).
  // `://` içeren her şey git için URL'dir (`file://`, `git://`, `git+ssh://` ...): yukarıdaki iki şema dışında ret.
  if (u.includes('://')) return false
  const m = /^(?:[A-Za-z0-9._~+][A-Za-z0-9._~+-]*@)?([A-Za-z0-9][A-Za-z0-9.-]*):[^:]/.exec(u)
  return m !== null && !isOwnHost(m[1]!)
}

/** inet_aton parçası: `0x`/`0X` onaltılık, baştaki `0` sekizlik, aksi halde onluk; geçersizse null. */
function inetPart(s: string): number | null {
  let v: number
  if (/^0x[0-9a-f]*$/i.test(s)) v = s.length === 2 ? 0 : parseInt(s.slice(2), 16)
  else if (/^0[0-7]*$/.test(s)) v = s === '0' ? 0 : parseInt(s, 8)
  else if (/^[1-9][0-9]*$/.test(s)) v = parseInt(s, 10)
  else return null
  return Number.isSafeInteger(v) && v <= 0xffffffff ? v : null
}

/** inet_aton biçimi: 1-4 parça (a, a.b, a.b.c, a.b.c.d); son parça kalan baytları doldurur. Sayısal IPv4 değilse null. */
function inetAton(h: string): number | null {
  const parts = h.split('.')
  if (parts.length > 4) return null
  const n = parts.map(inetPart)
  if (n.some((x) => x === null)) return null
  const v = n as number[]
  const last = v[v.length - 1]!
  if (last >= 2 ** (8 * (5 - v.length))) return null
  if (v.slice(0, -1).some((x) => x > 255)) return null
  let r = last
  v.slice(0, -1).forEach((x, i) => {
    r += x * 2 ** (8 * (3 - i))
  })
  return r
}

/** Geçerli (net.isIP === 6) IPv6 metnini 8 gruba açar; bölge kimliği (`%eth0`) atılır, sondaki noktalı IPv4 iki gruba çevrilir. */
function ip6Groups(addr: string): number[] {
  let s = addr.replace(/%.*$/, '')
  const m = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(s)
  if (m) {
    const v = inetAton(m[2]!) ?? 0
    s = `${m[1]}${(v >>> 16).toString(16)}:${(v & 0xffff).toString(16)}`
  }
  const [head = '', tail] = s.split('::')
  const h = head === '' ? [] : head.split(':')
  const t = tail === undefined || tail === '' ? [] : tail.split(':')
  const mid = tail === undefined ? [] : Array<string>(8 - h.length - t.length).fill('0')
  return [...h, ...mid, ...t].map((x) => parseInt(x, 16))
}

const isBlockedV4 = (v: number): boolean => v >>> 24 === 127 || v >>> 24 === 0 || ownV4().has(v)

function ownV4(): Set<number> {
  const out = new Set<number>()
  for (const list of Object.values(networkInterfaces())) for (const i of list ?? []) if (i.family === 'IPv4') out.add(inetAton(i.address) ?? -1)
  return out
}

/**
 * S-21 (INFO), S-22: origin bu makineyi gösteremez; aksi halde push bu makinedeki bir depoya (ve onun hook'larına) gider.
 * Reddedilenler: `localhost`, `*.localhost`, makinenin kendi adı; her inet_aton yazımındaki (`127.1`, `0x7f.1`, `2130706433`, sekizlik)
 * loopback (127/8) ve belirtilmemiş/"bu ağ" (0/8) IPv4; `::`, `::1`, v4-eşlenmiş/uyumlu biçimleri; makinenin arayüz adresleri.
 * ssh ve scp benzeri URL'ler "special" olmadığından WHATWG sayısal host'u normalleştirmez: burada yapılır. DNS ile loopback'e
 * çözülen başka adlar görülemez.
 */
function isOwnHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  const own = hostname().toLowerCase().replace(/\.$/, '')
  if (h === 'localhost' || h.endsWith('.localhost') || (own !== '' && (h === own || h === own.split('.')[0]))) return true
  if (isIP(h) === 6) {
    const g = ip6Groups(h)
    if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0 || g[5] === 0xffff)) return isBlockedV4(g[6]! * 65536 + g[7]!) // ::, ::1, ::a.b.c.d, ::ffff:a.b.c.d
    const key = g.join(':')
    for (const list of Object.values(networkInterfaces())) for (const i of list ?? []) if (i.family === 'IPv6' && isIP(i.address) === 6 && ip6Groups(i.address).join(':') === key) return true
    return false
  }
  const v = inetAton(h)
  if (v === null) return overflowsInet(h) // S-22a: 32 bit üstü parça macOS çözücüsünde sarar (6425673729 -> 127.0.0.1): fail closed
  return isBlockedV4(v)
}

/** Tüm parçalar sayısal (`0x..`/onluk/sekizlik) ve en az biri 32 bit'e sığmıyor: çözücü sarıp loopback'e çevirebilir. */
function overflowsInet(h: string): boolean {
  const parts = h.split('.')
  if (parts.length > 4 || !parts.every((x) => /^(0x[0-9a-f]*|\d+)$/i.test(x))) return false
  return parts.some((x) => {
    try {
      return BigInt(/^0x$/i.test(x) ? 0 : /^0x/i.test(x) ? x : /^0\d*$/.test(x) && x.length > 1 ? '0o' + x.slice(1) : x) > 0xffffffffn
    } catch {
      return false // 8/9 içeren sekizlik (`08.1`): geçersiz biçim, taşma değil; mevcut davranış (ad) korunur
    }
  })
}

/** Taramanın tutarlı olduğu durum (S-18, S-19): parmak izi alınan dosyalar, değerleri ve yeniden okunacak çalışma ağacı attributes yolları. */
interface Snapshot {
  readonly files: readonly string[]
  readonly value: string
  readonly attrs: readonly string[]
}

const present = (p: string): boolean => {
  try {
    lstatSync(p)
    return true
  } catch (e) {
    return (e as { code?: unknown }).code !== 'ENOENT' // okunamayan = var say (fail closed)
  }
}

/**
 * Parmak izi (S-18, S-19): `.git` gerçek dizin (inode), `commondir`/`gitdir` yok; her dosya için inode, boyut, mtime ve sha256
 * (yoksa `absent`). Dosya düzenli dosya değilse ya da durum bozuksa null.
 */
function snapshotValue(repoPath: string, files: readonly string[]): string | null {
  const gitDir = join(repoPath, '.git')
  try {
    const d = lstatSync(gitDir)
    if (!d.isDirectory() || present(join(gitDir, 'commondir')) || present(join(gitDir, 'gitdir'))) return null
    const parts = [`dir:${d.ino}`]
    for (const f of files) {
      let st
      try {
        st = lstatSync(f)
      } catch (e) {
        if ((e as { code?: unknown }).code !== 'ENOENT') return null
        parts.push(`${f}:absent`)
        continue
      }
      if (!st.isFile()) return null
      parts.push(`${f}:${st.ino}:${st.size}:${st.mtimeMs}:${createHash('sha256').update(readFileSync(f)).digest('hex')}`)
    }
    return parts.join('|')
  } catch {
    return null
  }
}

/** Çalışma ağacı `.gitattributes` dosyaları checkout ile meşru olarak değişir: eşitlik değil, içerik yeniden denetlenir (sürücü yok, düzenli dosya). */
function worktreeAttrsSafe(repoPath: string, attrs: readonly string[]): boolean {
  for (const rel of attrs) {
    const full = join(repoPath, rel)
    let st
    try {
      st = lstatSync(full)
    } catch (e) {
      if ((e as { code?: unknown }).code === 'ENOENT') continue
      return false
    }
    if (!st.isFile() || st.size > MAX_ATTR_BYTES) return false
    if (attrFindings(rel, readFileSync(full, 'utf8')).length > 0) return false
  }
  return true
}

const snapshotHolds = (repoPath: string, s: Snapshot): boolean => snapshotValue(repoPath, s.files) === s.value && worktreeAttrsSafe(repoPath, s.attrs)

/**
 * S-19, S-20: git'in okuduğu git dizini ve ortak dizin tam olarak `realpath(<repo>/.git)` olmalı. `.git/commondir` ya da
 * `.git/gitdir` varsa (config başka yerden okunur) ya da `.git` geçersiz olduğu için git `<repo>`'yu çıplak depo sayıyorsa ret.
 */
async function gitDirFindings(repoPath: string, bin: string): Promise<string[]> {
  const gitDir = join(repoPath, '.git')
  let real: string
  try {
    if (!lstatSync(gitDir).isDirectory()) return ['git_dir_unreadable']
    real = realpathSync(gitDir)
  } catch {
    return ['git_dir_unreadable']
  }
  const found = ['commondir', 'gitdir'].filter((n) => present(join(gitDir, n))).map((n) => `git_dir:${n}`)
  if (found.length > 0) return found
  const abs = await gitBytes(repoPath, ['rev-parse', '--absolute-git-dir'], bin)
  if (abs.code !== 0 || abs.stdout.toString('utf8') !== `${real}\n`) found.push('git_dir:mismatch')
  const common = await gitBytes(repoPath, ['rev-parse', '--path-format=absolute', '--git-common-dir'], bin)
  if (common.code !== 0 || common.stdout.toString('utf8') !== `${real}\n`) found.push('git_dir:common_mismatch')
  return found
}

/** İzin listesi + origin URL (yapılandırılan ve insteadOf sonrası etkin). Döner: bulgular ve taramanın tutarlı olduğu parmak izi. */
async function configScan(repoPath: string, bin: string): Promise<{ findings: string[]; snapshot: Snapshot | null }> {
  const dirFound = await gitDirFindings(repoPath, bin)
  if (dirFound.length > 0) return { findings: dirFound, snapshot: null }
  // S-19: git'in gerçekten okuduğu yerel yapılandırma dosyaları (include dahil) + info/attributes parmak izine girer.
  const gitDir = join(repoPath, '.git')
  const fileSet = new Set([join(gitDir, 'config'), join(gitDir, 'config.worktree'), join(gitDir, 'info', 'attributes')])
  const origins = await gitBytes(repoPath, ['config', '--list', '--show-origin', '--local', '-z'], bin)
  if (origins.code !== 0) return { findings: ['config_unreadable'], snapshot: null }
  const orec = origins.stdout.toString('utf8').split('\0')
  for (let i = 0; i + 1 < orec.length; i += 2) {
    const o = orec[i]!
    if (!o.startsWith('file:')) return { findings: [`config_origin:${o.slice(0, 40)}`], snapshot: null }
    const f = o.slice(5)
    fileSet.add(isAbsolute(f) ? f : join(repoPath, f))
  }
  const files = [...fileSet]
  const before = snapshotValue(repoPath, files)
  if (before === null) return { findings: ['git_dir_unreadable'], snapshot: null } // .git dizin değil ya da dosya düzenli dosya değil
  const found: string[] = []
  const cfg = await gitBytes(repoPath, ['config', '--list', '--show-origin', '--show-scope', '-z'], bin)
  if (cfg.code !== 0) return { findings: ['config_unreadable'], snapshot: null }
  const rec = cfg.stdout.toString('utf8').split('\0')
  const urls: string[] = []
  for (let i = 0; i + 2 < rec.length; i += 3) {
    const scope = rec[i]!
    if (scope === 'command') continue // TabTab'ın kendi -c bayrakları
    const kv = rec[i + 2]!
    const nl = kv.indexOf('\n')
    const key = nl < 0 ? kv : kv.slice(0, nl)
    const value = nl < 0 ? '' : kv.slice(nl + 1)
    if (scope !== 'local') {
      found.push(`${scope}:${key}`) // worktree / global / system / bilinmeyen kapsam: fail closed
      continue
    }
    if (ALLOWED_KEYS.has(key)) {
      if (key === 'remote.origin.url') urls.push(value)
    } else if (ALLOWED_BRANCH.test(key)) {
      if (key.endsWith('.remote') && value !== 'origin' && value !== '.') found.push(`${key}=${value.slice(0, 40)}`)
    } else found.push(key)
  }
  if (urls.length > 1) found.push('remote.origin.url:multiple')
  for (const u of urls) if (!isAllowedOriginUrl(u)) found.push('remote.origin.url:transport')
  if (urls.length === 1 && found.length === 0) {
    // Etkin URL (insteadOf / pushInsteadOf sonrası), sertleştirilmiş argümanlarla.
    for (const extra of [[], ['--push']]) {
      const r = await gitBytes(repoPath, ['remote', 'get-url', ...extra, 'origin'], bin)
      const eff = r.stdout.toString('utf8').trim()
      if (r.code !== 0 || eff.includes('\n') || !isAllowedOriginUrl(eff)) found.push(`remote.origin.url:effective${extra.join('')}`)
    }
  }
  const after = snapshotValue(repoPath, files)
  if (after === null || after !== before) found.push('config_changed')
  return { findings: found, snapshot: after === null ? null : { files, value: after, attrs: ['.gitattributes'] } }
}

/** Okuyucu ve depo spec okuyucusu için: izin listesi dışı yapılandırmada `UnsafeRepoConfigError` (S-17). */
export async function assertRepoConfig(repoPath: string, bin = 'git'): Promise<void> {
  const { findings } = await configScan(repoPath, bin)
  if (findings.length > 0) throw new UnsafeRepoConfigError(findings)
}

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
  return (await scanRepo(repoPath, refs, bin)).findings
}

async function scanRepo(repoPath: string, refs: string[], bin: string): Promise<{ findings: string[]; snapshot: Snapshot | null }> {
  const { findings: found, snapshot } = await configScan(repoPath, bin)
  if (snapshot === null) return { findings: found, snapshot }
  // Çalışma ağacındaki (izlenen + izlenmeyen) `.gitattributes` dosyaları; symlink ve büyük dosya okunmaz, reddedilir.
  const ls = await gitBytes(repoPath, ['ls-files', '-z', '--cached', '--others', '--', ':(glob)**/.gitattributes'], bin)
  if (ls.code !== 0) return { findings: [...found, 'attributes_unreadable'], snapshot }
  const files = new Set(ls.stdout.toString('utf8').split('\0').filter(Boolean))
  const attrs = new Set<string>(['.gitattributes', ...files])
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
      attrs.add(path)
      const b = await gitBytes(repoPath, ['cat-file', 'blob', `${ref}:${path}`], bin, undefined, MAX_ATTR_BYTES)
      if (b.code !== 0) found.push(`attributes:${ref}:${path}:unreadable`)
      else found.push(...attrFindings(`${ref}:${path}`, b.stdout.toString('utf8')))
    }
  }
  return { findings: found, snapshot: { ...snapshot, attrs: [...attrs] } }
}

/** Gerçek yürütücü: push / merge / tag. Deploy bu sürümde yapılandırılmamıştır ve açıkça başarısız olur (spec-0004 §4.5). */
export class GitCliExecutor implements GitExecutor {
  constructor(private readonly bin = 'git') {}

  async run(a: GitRun): Promise<GitRunResult> {
    const p = a.params
    const out = (r: { code: number; stdout: string; stderr: string }): GitRunResult => ({ ok: r.code === 0, output: clip((r.stdout + r.stderr).trim()) })
    let snap: Snapshot | null = null
    if (a.kind !== 'deploy') {
      const refs = a.kind === 'merge' ? [p.into!, p.from!] : a.kind === 'tag' ? [p.ref ?? 'HEAD'] : [`refs/heads/${p.branch}`]
      const scan = await scanRepo(a.repoPath, refs, this.bin)
      if (scan.findings.length > 0) throw new UnsafeRepoConfigError(scan.findings)
      snap = scan.snapshot
    }
    // S-18: her çağrıdan hemen önce yapılandırma dosyaları taramadakiyle aynı olmalı; değiştiyse hiçbir şey başlatılmaz.
    // S-19: dosyalar = git'in okuduğu yerel yapılandırma dosyaları + info/attributes; çalışma ağacı .gitattributes içerikçe yeniden denetlenir.
    // Kalan boşluk: bu denetim ile git'in dosyaları okuması arasındaki (milisaniye altı) pencere; aynı kullanıcı yetkisinde bir yarışçı gerektirir.
    const git = (repoPath: string, args: string[], bin: string): ReturnType<typeof gitRaw> => {
      if (snap === null || !snapshotHolds(repoPath, snap)) throw new UnsafeRepoConfigError(['config_changed'])
      return gitRaw(repoPath, args, bin)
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

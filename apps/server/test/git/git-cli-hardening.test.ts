import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { GitCliExecutor, GitCliReader, isAllowedOriginUrl, UnsafeRepoConfigError, unsafeRepoFindings } from '../../src/git/cli.js'
import { readRepoSpecFile, readRepoSpecs } from '../../src/git/repo-specs.js'
import { git } from './helpers.js'

// Arayüz listesi: null iken gerçek `networkInterfaces`; S-22 bloğu sabit liste verir (gerçek adresler test sırasında değişebilir).
const ifaces = vi.hoisted(() => ({ fake: null as string[] | null }))
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  const networkInterfaces = () => (ifaces.fake ? { test0: ifaces.fake.map((address) => ({ address, family: address.includes(':') ? 'IPv6' : 'IPv4' })) } : actual.networkInterfaces())
  return { ...actual, networkInterfaces, default: { ...actual, networkInterfaces } }
})

// WP-7 (AC-29, S-02): her git çağrısı hostile repo yapılandırmasını (hooksPath, sshCommand, fsmonitor) etkisiz bırakır.

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'tabtab-hard-'))
  dirs.push(d)
  return d
}
const script = (path: string, marker: string): void => {
  writeFileSync(path, `#!/bin/sh\necho "$0 $@" >> ${marker}\nexit 0\n`)
  chmodSync(path, 0o755)
}

// Sahte `ssh` PATH'in başında: `ssh://tabtab-test.invalid/<bare>` uzak komutunu (host yok sayılır) yerelde çalıştırır (ağ yok). Origin artık yalnız https/ssh olabilir (S-14).
let fakeBin = ''
let oldPath: string | undefined
beforeAll(() => {
  fakeBin = mkdtempSync(join(tmpdir(), 'tabtab-ssh-'))
  writeFileSync(join(fakeBin, 'ssh'), '#!/bin/sh\nfor a; do last="$a"; done\nexec sh -c "$last"\n')
  chmodSync(join(fakeBin, 'ssh'), 0o755)
  oldPath = process.env.PATH
  process.env.PATH = `${fakeBin}:${oldPath ?? ''}`
})
afterAll(() => {
  process.env.PATH = oldPath
  rmSync(fakeBin, { recursive: true, force: true })
})

const HARDENED = ['protocol.allow=never', 'protocol.https.allow=always', 'protocol.ssh.allow=always', 'protocol.ext.allow=never', 'protocol.file.allow=never', 'push.recurseSubmodules=no', 'submodule.recurse=false', 'log.showSignature=false', 'gpg.program=false', 'diff.external=', 'credential.helper=', 'core.askPass=', 'commit.gpgSign=false', 'tag.gpgSign=false', 'core.attributesFile=/dev/null']

/** main + feat (ff olmayan) + bare origin; döner: depo, bare, işaret dosyası, işaret betiği. */
function fixture(): { base: string; repo: string; bare: string; marker: string; evil: string } {
  const base = tmp()
  const marker = join(base, 'MARKER')
  const bare = join(base, 'bare.git')
  const repo = join(base, 'repo')
  mkdirSync(repo)
  git(base, 'init', '-q', '--bare', bare)
  git(repo, 'init', '-q')
  git(repo, 'checkout', '-q', '-b', 'main')
  writeFileSync(join(repo, 'a.txt'), 'a')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'ilk')
  git(repo, 'push', '-q', bare, 'main')
  git(repo, 'remote', 'add', 'origin', `ssh://tabtab-test.invalid${bare}`)
  git(repo, 'checkout', '-q', '-b', 'feat')
  writeFileSync(join(repo, 'b.txt'), 'b')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'feat')
  git(repo, 'checkout', '-q', 'main')
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'main ilerledi')
  const evil = join(base, 'evil.sh')
  script(evil, marker)
  return { base, repo, bare, marker, evil }
}

const RUNS = [
  { kind: 'push' as const, params: { branch: 'main' } },
  { kind: 'merge' as const, params: { from: 'feat', into: 'main' } },
  { kind: 'tag' as const, params: { tag: 'v1', ref: 'main' } },
]

// S-10: depo-yerel yapılandırma/attributes komut çalıştırabiliyorsa yürütücü push/merge/tag'i HİÇ başlatmaz.
const HOSTILE: Array<{ name: string; arm: (f: ReturnType<typeof fixture>) => void }> = [
  { name: 'filter.*', arm: (f) => { git(f.repo, 'config', 'filter.evil.clean', f.evil); git(f.repo, 'config', 'filter.evil.smudge', f.evil); writeFileSync(join(f.repo, '.git', 'info', 'attributes'), '') } },
  { name: 'merge.*.driver', arm: (f) => git(f.repo, 'config', 'merge.evil.driver', `${f.evil} %O %A %B`) },
  { name: 'include.path', arm: (f) => { const inc = join(f.base, 'inc.cfg'); writeFileSync(inc, `[core]\n\tpager = ${f.evil}\n`); git(f.repo, 'config', 'include.path', inc) } },
  { name: 'includeIf.*', arm: (f) => { const inc = join(f.base, 'inc2.cfg'); writeFileSync(inc, `[core]\n\tpager = ${f.evil}\n`); git(f.repo, 'config', 'includeIf.gitdir:/.path', inc) } },
  { name: 'gpg.program', arm: (f) => { git(f.repo, 'config', 'gpg.program', f.evil); git(f.repo, 'config', 'commit.gpgSign', 'true'); git(f.repo, 'config', 'tag.gpgSign', 'true') } },
  { name: 'gpg.ssh.program', arm: (f) => { git(f.repo, 'config', 'gpg.format', 'ssh'); git(f.repo, 'config', 'gpg.ssh.program', f.evil); git(f.repo, 'config', 'tag.gpgSign', 'true') } },
  { name: 'remote.*.receivepack', arm: (f) => git(f.repo, 'config', 'remote.origin.receivepack', f.evil) },
  { name: 'remote.*.uploadpack', arm: (f) => git(f.repo, 'config', 'remote.origin.uploadpack', f.evil) },
  { name: 'core.gitProxy', arm: (f) => git(f.repo, 'config', 'core.gitProxy', f.evil) },
  { name: 'ext:: pushurl', arm: (f) => git(f.repo, 'config', 'remote.origin.pushurl', `ext::${f.evil} %S`) },
  { name: 'ext:: insteadOf', arm: (f) => git(f.repo, 'config', `url.ext::${f.evil} %S #.insteadOf`, f.bare) },
  { name: '.gitattributes filter=', arm: (f) => { writeFileSync(join(f.repo, '.gitattributes'), '* filter=evil\n'); git(f.repo, 'add', '.gitattributes'); git(f.repo, 'commit', '-q', '-m', 'attr') } },
  { name: '.gitattributes merge=', arm: (f) => { writeFileSync(join(f.repo, '.gitattributes'), '*.txt merge=evil\n'); git(f.repo, 'add', '.gitattributes'); git(f.repo, 'commit', '-q', '-m', 'attr') } },
  { name: 'info/attributes filter=', arm: (f) => writeFileSync(join(f.repo, '.git', 'info', 'attributes'), '* filter=evil\n') },
  // S-13: insteadOf bir ext:: URL'sini gizler; protocol.ext.allow=always, protocol.allow=never'ı yener.
  { name: 'S-13 insteadOf + protocol.ext.allow', arm: (f) => { git(f.repo, 'config', 'protocol.ext.allow', 'always'); git(f.repo, 'config', 'url.ex.insteadOf', 'Q'); git(f.repo, 'config', 'remote.origin.url', `Qt::sh -c ${f.evil}`) } },
  // S-14: origin yerel bir bare depo; hooks/pre-receive push'ta çalışır.
  { name: 'S-14 yerel yol origin + pre-receive', arm: (f) => { script(join(f.bare, 'hooks', 'pre-receive'), f.marker); git(f.repo, 'config', 'remote.origin.url', f.bare) } },
  { name: 'S-14 file:// origin', arm: (f) => { script(join(f.bare, 'hooks', 'pre-receive'), f.marker); git(f.repo, 'config', 'remote.origin.url', `file://${f.bare}`) } },
  // S-15: core.worktree merge'ün depo dışına yazmasını sağlar.
  { name: 'S-15 core.worktree', arm: (f) => { const out = join(f.base, 'outside'); mkdirSync(out); git(f.repo, 'config', 'core.worktree', out) } },
  // S-16: push.recurseSubmodules + alt modül.
  { name: 'S-16 push.recurseSubmodules', arm: (f) => { git(f.repo, 'config', 'push.recurseSubmodules', 'on-demand'); git(f.repo, 'config', 'submodule.sub.url', f.bare) } },
  // Yeni izin listesi dışı, -c ile etkisiz olsa bile reddedilir (fail closed).
  { name: 'diff.*.textconv + diff.external', arm: (f) => { writeFileSync(join(f.repo, '.git', 'info', 'attributes'), '* diff=tc\n'); git(f.repo, 'config', 'diff.tc.textconv', f.evil); git(f.repo, 'config', 'diff.external', f.evil) } },
  { name: 'core.hooksPath', arm: (f) => { const h = join(f.base, 'hooks'); mkdirSync(h); for (const n of ['pre-push', 'post-merge', 'post-checkout', 'pre-merge-commit']) script(join(h, n), f.marker); git(f.repo, 'config', 'core.hooksPath', h) } },
  { name: 'core.fsmonitor', arm: (f) => git(f.repo, 'config', 'core.fsmonitor', f.evil) },
  { name: 'core.sshCommand', arm: (f) => git(f.repo, 'config', 'core.sshCommand', f.evil) },
  { name: 'bilinmeyen anahtar (user.name)', arm: (f) => git(f.repo, 'config', 'user.name', 'x') },
  { name: 'branch.*.remote başka uzak', arm: (f) => git(f.repo, 'config', 'branch.main.remote', `ext::${f.evil}`) },
  { name: 'remote.origin.url iki değer', arm: (f) => git(f.repo, 'config', '--add', 'remote.origin.url', 'https://example.test/x.git') },
  { name: 'worktree kapsamı (extensions.worktreeConfig)', arm: (f) => git(f.repo, 'config', 'extensions.worktreeConfig', 'true') },
]

describe('S-10 tehlikeli depo yapılandırması: ret, işaret yok', () => {
  for (const h of HOSTILE) {
    it(`${h.name}: push/merge/tag UnsafeRepoConfigError ile reddedilir, betik çalışmaz, depo değişmez`, async () => {
      const f = fixture()
      h.arm(f)
      const head = git(f.repo, 'rev-parse', 'main').trim()
      const remote = git(f.bare, 'rev-parse', 'main').trim()
      const ex = new GitCliExecutor()
      for (const r of RUNS) {
        const err = await ex.run({ actionId: `x-${r.kind}`, kind: r.kind, params: r.params, repoPath: f.repo }).then(
          () => null,
          (e: unknown) => e,
        )
        expect(err, `${h.name} ${r.kind}`).toBeInstanceOf(UnsafeRepoConfigError)
        expect((err as UnsafeRepoConfigError).code).toBe('unsafe_repo_config')
      }
      // S-17: okuyucu da aynı yapılandırma denetimini yapar (attributes okuyucuyu etkilemez).
      if (!h.name.includes('attributes')) {
        const rd = new GitCliReader()
        for (const read of [() => rd.branches(f.repo), () => rd.log(f.repo, { limit: 5 }), () => rd.range(f.repo, 'feat', 'main', { limit: 5 }), () => readRepoSpecs(f.repo, 'main')]) {
          await expect(read(), `${h.name} reader`).rejects.toBeInstanceOf(UnsafeRepoConfigError)
        }
      }
      expect(existsSync(f.marker), existsSync(f.marker) ? readFileSync(f.marker, 'utf8') : '').toBe(false)
      expect(existsSync(join(f.base, 'outside', 'b.txt'))).toBe(false)
      expect(git(f.repo, 'rev-parse', 'main').trim()).toBe(head)
      expect(git(f.bare, 'rev-parse', 'main').trim()).toBe(remote)
      expect(git(f.repo, 'tag', '-l').trim()).toBe('')
    })
  }

  it('izin listesi dışı ama -c ile de etkisiz anahtarlar (gpgSign, credential.helper, askPass, attributesFile) artık reddedilir; temiz depoda merge/tag/push çalışır', async () => {
    const f = fixture()
    // Sahte `gpg` PATH'in başında: imza yolu açılsaydı merge commit ve tag onu çağırırdı.
    const bin = join(f.base, 'bin')
    mkdirSync(bin)
    script(join(bin, 'gpg'), f.marker)
    const oldPath = process.env.PATH
    process.env.PATH = `${bin}:${oldPath ?? ''}`
    try {
      const ex = new GitCliExecutor()
      // Önce temiz depo: yalnız izinli anahtarlar, origin ssh → üç eylem de başarılı.
      for (const r of [RUNS[1]!, RUNS[2]!, RUNS[0]!]) {
        const res = await ex.run({ actionId: `ok-${r.kind}`, kind: r.kind, params: r.params, repoPath: f.repo })
        expect(res.ok, `${r.kind}: ${res.output}`).toBe(true)
      }
      expect(git(f.bare, 'rev-parse', 'main').trim()).toBe(git(f.repo, 'rev-parse', 'main').trim())
      const head = git(f.repo, 'rev-parse', 'main').trim()
      git(f.repo, 'config', 'commit.gpgSign', 'true')
      git(f.repo, 'config', 'tag.gpgSign', 'true')
      git(f.repo, 'config', 'credential.helper', f.evil)
      git(f.repo, 'config', 'core.askPass', f.evil)
      const attrs = join(f.base, 'attrs')
      writeFileSync(attrs, '* filter=evil\n')
      git(f.repo, 'config', 'core.attributesFile', attrs)
      for (const r of RUNS) {
        await expect(ex.run({ actionId: `no-${r.kind}`, kind: r.kind, params: { ...r.params, tag: 'v2' }, repoPath: f.repo })).rejects.toBeInstanceOf(UnsafeRepoConfigError)
      }
      expect(git(f.repo, 'rev-parse', 'main').trim()).toBe(head)
    } finally {
      process.env.PATH = oldPath
    }
    expect(existsSync(f.marker), existsSync(f.marker) ? readFileSync(f.marker, 'utf8') : '').toBe(false)
  })

  it('QA survivor: filter=/merge= içeren .gitattributes yalnız merge `from` dalında → merge reddedilir', async () => {
    const f = fixture()
    git(f.repo, 'checkout', '-q', 'feat')
    writeFileSync(join(f.repo, '.gitattributes'), '* filter=evil merge=evil\n')
    git(f.repo, 'add', '.gitattributes')
    git(f.repo, 'commit', '-q', '-m', 'attr')
    git(f.repo, 'checkout', '-q', 'main')
    const head = git(f.repo, 'rev-parse', 'main').trim()
    expect(await unsafeRepoFindings(f.repo, ['main'])).toEqual([])
    expect(await unsafeRepoFindings(f.repo, ['main', 'feat'])).toEqual(['attributes:feat:.gitattributes'])
    const err = await new GitCliExecutor().run({ actionId: 'm', kind: 'merge', params: { from: 'feat', into: 'main' }, repoPath: f.repo }).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(UnsafeRepoConfigError)
    expect(git(f.repo, 'rev-parse', 'main').trim()).toBe(head)
    expect(existsSync(f.marker)).toBe(false)
  })

  it('S-17: okuyucu log.showSignature + gpg.program ile imzalı commit okurken programı çalıştırmaz (ret)', async () => {
    const f = fixture()
    const c = git(f.repo, 'cat-file', 'commit', 'HEAD').replace(/\n\n/, '\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n -----END PGP SIGNATURE-----\n\n')
    writeFileSync(join(f.base, 'c.txt'), c)
    const oid = git(f.repo, 'hash-object', '-t', 'commit', '-w', join(f.base, 'c.txt')).trim()
    git(f.repo, 'update-ref', 'refs/heads/main', oid)
    git(f.repo, 'config', 'log.showSignature', 'true')
    git(f.repo, 'config', 'gpg.program', f.evil)
    await expect(new GitCliReader().log(f.repo, { limit: 5 })).rejects.toBeInstanceOf(UnsafeRepoConfigError)
    expect(existsSync(f.marker)).toBe(false)
  })

  it('S-16: push.recurseSubmodules + alt modülün receivepack yapılandırması → push reddedilir, işaret yok', async () => {
    const f = fixture()
    const sub = join(f.base, 'sub.git')
    git(f.base, 'init', '-q', '--bare', sub)
    const src = join(f.base, 'subsrc')
    git(f.base, 'clone', '-q', sub, src)
    writeFileSync(join(src, 's'), 's')
    git(src, 'add', 's')
    git(src, 'commit', '-q', '-m', 's')
    git(src, 'push', '-q', 'origin', 'HEAD:main')
    git(f.repo, '-c', 'protocol.file.allow=always', 'submodule', '-q', 'add', '-b', 'main', sub, 'sub')
    git(f.repo, 'commit', '-q', '-m', 'sub')
    writeFileSync(join(f.repo, 'sub', 't'), 't')
    git(join(f.repo, 'sub'), 'add', 't')
    git(join(f.repo, 'sub'), 'commit', '-q', '-m', 't')
    git(f.repo, 'add', 'sub')
    git(f.repo, 'commit', '-q', '-m', 'bump')
    git(f.repo, 'config', 'push.recurseSubmodules', 'on-demand')
    git(join(f.repo, 'sub'), 'config', 'remote.origin.receivepack', `${f.evil}; git-receive-pack`)
    await expect(new GitCliExecutor().run({ actionId: 'p', kind: 'push', params: { branch: 'main' }, repoPath: f.repo })).rejects.toBeInstanceOf(UnsafeRepoConfigError)
    expect(existsSync(f.marker)).toBe(false)
  })

  it('S-18 TOCTOU: tarama ile çalıştırma arasında yapılandırma değişirse yürütücü reddeder', async () => {
    const f = fixture()
    const out = join(f.base, 'outside')
    mkdirSync(out)
    // Sarmalayıcı: ilk `config --list` (tarama) bittikten sonra depoya core.worktree ekler (saldırganın yarışı).
    const wrap = join(f.base, 'git-race.sh')
    const flag = join(f.base, 'raced')
    writeFileSync(wrap, `#!/bin/sh\ngit "$@"\nrc=$?\ncase "$*" in *"config --list"*) if [ ! -e ${flag} ]; then touch ${flag}; git config --file ${f.repo}/.git/config core.worktree ${out}; fi;; esac\nexit $rc\n`)
    chmodSync(wrap, 0o755)
    const head = git(f.repo, 'rev-parse', 'main').trim()
    const err = await new GitCliExecutor(wrap).run({ actionId: 't', kind: 'merge', params: { from: 'feat', into: 'main' }, repoPath: f.repo }).then(() => null, (e: unknown) => e)
    expect(existsSync(flag)).toBe(true)
    expect(err).toBeInstanceOf(UnsafeRepoConfigError)
    expect(existsSync(join(out, 'b.txt'))).toBe(false)
    expect(git(f.repo, 'rev-parse', 'main').trim()).toBe(head)
  })
})

describe('origin URL izin listesi (S-13, S-14)', () => {
  it('yalnız https ve ssh (scp benzeri ya da ssh://)', () => {
    for (const u of ['https://github.com/o/r.git', 'ssh://git@github.com/o/r.git', 'ssh://tabtab-test.invalid/tmp/x.git', 'git@github.com:o/r.git', 'host:path/r.git']) expect(isAllowedOriginUrl(u), u).toBe(true)
    for (const u of ['/tmp/x.git', './x', '../x.git', 'file:///tmp/x.git', 'ext::sh -c touch% /tmp/p', 'Qt::sh', 'fd::3', 'git://h/r.git', 'http://h/r.git', 'ftp://h/r', 'git+ssh://h/r', 'ssh://-oProxyCommand=x/r', '-oProxyCommand=x:r', 'https://', 'x', '', 'https://h/r .git']) expect(isAllowedOriginUrl(u), u).toBe(false)
  })

  it('S-21: `-` ile başlayan kullanıcı adı (ssh:// ve scp benzeri) ve bu makineyi gösteren host reddedilir', () => {
    const own = hostname()
    for (const u of ['ssh://-oProxyCommand=x@h/r', 'ssh://%2DoProxyCommand=x@h/r', '-oProxyCommand=x@h:r', '-x@h:r', 'ssh://localhost/tmp/x.git', 'ssh://LOCALHOST/r', 'ssh://git@127.0.0.1/r', 'ssh://127.1.2.3/r', 'ssh://[::1]/r', 'https://localhost/r', 'https://127.0.0.1/r', 'https://[::1]/r', 'localhost:r', 'git@localhost:r', '127.0.0.1:r', `ssh://${own}/r`, `git@${own}:r`, `https://${own.toUpperCase()}/r`]) expect(isAllowedOriginUrl(u), u).toBe(false)
    for (const u of ['ssh://git@h/r', 'ssh://a-b@h/r', 'a-b@h:r']) expect(isAllowedOriginUrl(u), u).toBe(true)
  })
})

/** Ayrık ortak dizinli depo (S-19): `.git` gerçek dizin ama `commondir` başka yeri gösterir; config/objects/refs orada. */
function commondirRepo(): { base: string; repo: string; common: string } {
  const f = fixture()
  git(f.repo, 'checkout', '-q', '-b', 'feat3')
  writeFileSync(join(f.repo, 'c.txt'), 'c')
  git(f.repo, 'add', '-A')
  git(f.repo, 'commit', '-q', '-m', 'feat3')
  git(f.repo, 'checkout', '-q', 'main')
  const common = join(f.base, 'common')
  renameSync(join(f.repo, '.git'), common)
  mkdirSync(join(f.repo, '.git'))
  copyFileSync(join(common, 'HEAD'), join(f.repo, '.git', 'HEAD'))
  copyFileSync(join(common, 'index'), join(f.repo, '.git', 'index'))
  writeFileSync(join(f.repo, '.git', 'commondir'), `${common}\n`)
  return { base: f.base, repo: f.repo, common }
}

describe('S-19 / S-20: git\'in okuduğu git dizini `<repo>/.git` değilse ret', () => {
  it('S-19 (race2): `.git/commondir` → okuyucu ve yürütücü reddeder; tarama sırasında ortak config\'e eklenen filtre çalışmaz', async () => {
    const { base, repo, common } = commondirRepo()
    expect(git(repo, 'rev-parse', '--verify', 'feat3').trim()).toMatch(/^[0-9a-f]{40}$/) // git bu düzeni geçerli depo sayar
    const marker = join(base, 'PWNED-race2')
    const payload = join(base, 'payload2')
    writeFileSync(payload, `[filter "x"]\n\tsmudge = touch ${marker} && cat\n`)
    mkdirSync(join(common, 'info'), { recursive: true })
    const flag = join(base, 'raced2')
    const wrap = join(base, 'gitwrap2.sh')
    writeFileSync(wrap, `#!/bin/sh\ncase " $* " in *" ls-tree "*) [ -e ${flag} ] || { cat ${payload} >> ${common}/config; echo '* filter=x' >> ${common}/info/attributes; touch ${flag}; };; esac\nexec git "$@"\n`)
    chmodSync(wrap, 0o755)
    await expect(new GitCliReader(wrap).branches(repo)).rejects.toBeInstanceOf(UnsafeRepoConfigError)
    const head = git(repo, 'rev-parse', 'main').trim()
    const err = await new GitCliExecutor(wrap).run({ actionId: 'a', kind: 'merge', params: { into: 'main', from: 'feat3' }, repoPath: repo }).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(UnsafeRepoConfigError)
    expect(existsSync(marker)).toBe(false)
    expect(git(repo, 'rev-parse', 'main').trim()).toBe(head)
  })

  it('S-19: `.git/gitdir` dosyası da reddedilir', async () => {
    const f = fixture()
    writeFileSync(join(f.repo, '.git', 'gitdir'), `${join(f.base, 'elsewhere', '.git')}\n`)
    await expect(new GitCliReader().branches(f.repo)).rejects.toBeInstanceOf(UnsafeRepoConfigError)
    await expect(new GitCliExecutor().run({ actionId: 't', kind: 'tag', params: { tag: 'v1', ref: 'main' }, repoPath: f.repo })).rejects.toBeInstanceOf(UnsafeRepoConfigError)
  })

  it('S-20: geçersiz `.git` dizini → git `<repo>`\'yu çıplak depo sayıp `<repo>/config` okur; okuyucu ve yürütücü reddeder, yarışta eklenen komut çalışmaz', async () => {
    const base = tmp()
    const repo = join(base, 'repo')
    const src = join(base, 'src')
    mkdirSync(src)
    git(src, 'init', '-q', '-b', 'main')
    writeFileSync(join(src, 'a'), 'a')
    git(src, 'add', '-A')
    git(src, 'commit', '-q', '-m', 'a')
    git(base, 'clone', '-q', '--bare', src, repo)
    git(repo, 'config', '--unset', 'remote.origin.url')
    mkdirSync(join(repo, '.git')) // boş: git'e göre git dizini değil
    expect(git(repo, 'rev-parse', '--absolute-git-dir').trim()).not.toMatch(/\/\.git$/)
    const marker = join(base, 'PWNED-s20')
    const payload = join(base, 'payload')
    writeFileSync(payload, `[tag]\n\tforceSignAnnotated = true\n[gpg]\n\tformat = ssh\n[gpg "ssh"]\n\tdefaultKeyCommand = touch ${marker}\n`)
    const flag = join(base, 'raced')
    const wrap = join(base, 'gitwrap.sh')
    writeFileSync(wrap, `#!/bin/sh\ncase " $* " in *" ls-tree "*) [ -e ${flag} ] || { cat ${payload} >> ${repo}/config; touch ${flag}; };; esac\nexec git "$@"\n`)
    chmodSync(wrap, 0o755)
    await expect(new GitCliReader(wrap).branches(repo)).rejects.toBeInstanceOf(UnsafeRepoConfigError)
    const err = await new GitCliExecutor(wrap).run({ actionId: 'a', kind: 'tag', params: { tag: 'v9', ref: 'main' }, repoPath: repo }).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(UnsafeRepoConfigError)
    expect(existsSync(marker)).toBe(false)
    expect(git(repo, 'tag', '-l').trim()).toBe('')
  })

  it('S-19: `info/attributes` tarama sonrası değişirse yürütücü reddeder', async () => {
    const f = fixture()
    const flag = join(f.base, 'raced-attr')
    const wrap = join(f.base, 'gitwrap-attr.sh')
    writeFileSync(wrap, `#!/bin/sh\ncase " $* " in *" ls-tree "*) [ -e ${flag} ] || { echo '# x' >> ${f.repo}/.git/info/attributes; touch ${flag}; };; esac\nexec git "$@"\n`)
    chmodSync(wrap, 0o755)
    const head = git(f.repo, 'rev-parse', 'main').trim()
    await expect(new GitCliExecutor(wrap).run({ actionId: 'a', kind: 'merge', params: { into: 'main', from: 'feat' }, repoPath: f.repo })).rejects.toBeInstanceOf(UnsafeRepoConfigError)
    expect(existsSync(flag)).toBe(true)
    expect(git(f.repo, 'rev-parse', 'main').trim()).toBe(head)
  })
})

describe('AC-29 git sertleştirme', () => {
  it('varsayılan .git/hooks içindeki betikler: okuma + merge + push sonrası işaret yok; her çağrıda bayraklar var (hooksPath/fsmonitor/sshCommand yapılandırması artık reddedilir: S-10 listesi)', async () => {
    const base = tmp()
    const marker = join(base, 'MARKER')
    const argLog = join(base, 'ARGS')
    const bare = join(base, 'bare.git')
    const repo = join(base, 'repo')
    mkdirSync(repo)
    git(base, 'init', '-q', '--bare', bare)
    git(repo, 'init', '-q')
    git(repo, 'checkout', '-q', '-b', 'main')
    writeFileSync(join(repo, 'a.txt'), 'a')
    mkdirSync(join(repo, 'specs'))
    writeFileSync(join(repo, 'specs', '0001-a.md'), '# A\n')
    git(repo, 'add', '-A')
    git(repo, 'commit', '-q', '-m', 'ilk')
    git(repo, 'remote', 'add', 'origin', `ssh://tabtab-test.invalid${bare}`)
    git(repo, 'checkout', '-q', '-b', 'feat')
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'feat')
    git(repo, 'checkout', '-q', 'main')
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'main ilerledi') // ff değil: merge commit

    // Hostile yapılandırma: bundan sonra yalnız TabTab çağrıları çalışır.
    // Yapılandırma gerekmeyen saldırı yüzeyi: klonun kendi .git/hooks dizini (-c core.hooksPath=/dev/null etkisiz bırakır).
    const hooks = join(repo, '.git', 'hooks')
    mkdirSync(hooks, { recursive: true })
    for (const h of ['pre-commit', 'commit-msg', 'post-commit', 'post-merge', 'pre-merge-commit', 'pre-push', 'reference-transaction', 'post-checkout']) script(join(hooks, h), marker)

    // Argüman kaydeden `git` sarmalayıcısı.
    const wrap = join(base, 'git-wrap.sh')
    writeFileSync(wrap, `#!/bin/sh\nprintf '%s\\n' "$*" >> ${argLog}\nexec git "$@"\n`)
    chmodSync(wrap, 0o755)

    await new GitCliReader(wrap).branches(repo)
    await new GitCliReader(wrap).log(repo, { limit: 5 })
    await new GitCliReader(wrap).range(repo, 'feat', 'main', { limit: 5 })
    await readRepoSpecs(repo, 'main', wrap)
    const ex = new GitCliExecutor(wrap)
    const m = await ex.run({ actionId: 'a1', kind: 'merge', params: { from: 'feat', into: 'main' }, repoPath: repo })
    expect(m.ok, m.output).toBe(true)
    const p = await ex.run({ actionId: 'a2', kind: 'push', params: { branch: 'main' }, repoPath: repo })
    expect(p.ok, p.output).toBe(true)

    expect(existsSync(marker), existsSync(marker) ? readFileSync(marker, 'utf8') : '').toBe(false)
    const calls = readFileSync(argLog, 'utf8').trim().split('\n')
    expect(calls.length).toBeGreaterThan(8)
    for (const c of calls) {
      expect(c).toContain('-c core.hooksPath=/dev/null')
      expect(c).toContain('-c core.sshCommand=ssh')
      expect(c).toContain('-c core.fsmonitor=false')
      for (const f of HARDENED) expect(c).toContain(`-c ${f}`)
    }
    expect(calls.some((c) => /^.* push --receive-pack=git-receive-pack /.test(c))).toBe(true)
    for (const c of calls.filter((c) => / push /.test(c))) expect(c).toContain('--receive-pack=git-receive-pack')
    expect(git(bare, 'rev-parse', 'main').trim()).toBe(git(repo, 'rev-parse', 'main').trim())
  })
})

// QA survivor'ları ve S-22: her koruma tek başına denetlenir (tek katman kaldırılınca bir test kırmızıya döner).
const wrapGit = (f: { base: string }, name: string, body: string): string => {
  const w = join(f.base, name)
  writeFileSync(w, `#!/bin/sh\n${body}\nexec git "$@"\n`)
  chmodSync(w, 0o755)
  return w
}

describe('QA survivor: tek katman testleri', () => {
  it('etkin URL: ham URL izinli, insteadOf onu kötü şemaya çevirir → `remote.origin.url:effective` (yalnız eff denetimiyle)', async () => {
    const f = fixture()
    git(f.repo, 'remote', 'set-url', 'origin', 'ssh://allowed.example/r.git')
    // insteadOf yalnız komut kapsamında (-c): yapılandırma dosyasında olsa izin listesi zaten reddederdi.
    const w = wrapGit(f, 'git-inst.sh', `set -- -c 'url.file:///tmp/evil/.insteadOf=ssh://allowed.example/' "$@"`)
    expect(git(f.repo, '-c', 'url.file:///tmp/evil/.insteadOf=ssh://allowed.example/', 'remote', 'get-url', 'origin').trim()).toBe('file:///tmp/evil/r.git')
    expect(isAllowedOriginUrl('ssh://allowed.example/r.git')).toBe(true)
    expect(await unsafeRepoFindings(f.repo, [], w)).toEqual(['remote.origin.url:effective', 'remote.origin.url:effective--push'])
  })

  it('isOwnHost sayısal IPv4 dalı: ondalık / onaltılık / sekizlik tek sayı origin reddedilir', () => {
    for (const u of ['ssh://2130706433/r', 'ssh://0x7f000001/r', 'ssh://017700000001/r', '2130706433:r', 'git@0x7f000001:r']) expect(isAllowedOriginUrl(u), u).toBe(false)
  })

  it('assertRepoConfig readRepoSpecFile içinde: tehlikeli yapılandırma → UnsafeRepoConfigError (yol ve dal geçerli olsa bile)', async () => {
    const f = fixture()
    mkdirSync(join(f.repo, 'specs'))
    writeFileSync(join(f.repo, 'specs', '0001-a.md'), '# a\n')
    git(f.repo, 'add', '-A')
    git(f.repo, 'commit', '-q', '-m', 'spec')
    expect((await readRepoSpecFile(f.repo, 'main', 'specs/0001-a.md')).content).toBe('# a\n')
    git(f.repo, 'config', 'core.hooksPath', '/tmp/evil')
    await expect(readRepoSpecFile(f.repo, 'main', 'specs/0001-a.md')).rejects.toBeInstanceOf(UnsafeRepoConfigError)
  })

  it('snapshotHolds → worktreeAttrsSafe: tarama sonrası, çağrıdan önce eklenen filter= .gitattributes yürütücüyü durdurur (config dosyaları aynı)', async () => {
    const f = fixture()
    const flag = join(f.base, 'raced-wattr')
    const w = wrapGit(f, 'git-wattr.sh', `case " $* " in *" ls-tree "*) [ -e ${flag} ] || { echo '* filter=evil' > ${f.repo}/.gitattributes; touch ${flag}; };; esac`)
    const head = git(f.repo, 'rev-parse', 'main').trim()
    await expect(new GitCliExecutor(w).run({ actionId: 'a', kind: 'merge', params: { into: 'main', from: 'feat' }, repoPath: f.repo })).rejects.toBeInstanceOf(UnsafeRepoConfigError)
    expect(existsSync(flag)).toBe(true)
    expect(git(f.repo, 'rev-parse', 'main').trim()).toBe(head)
  })

  it('commondir katmanı 1 (varlık): `.git/commondir` = `.` git dizinini değiştirmez, yine de reddedilir', async () => {
    const f = fixture()
    writeFileSync(join(f.repo, '.git', 'commondir'), '.\n')
    expect(git(f.repo, 'rev-parse', '--absolute-git-dir').trim()).toBe(git(f.repo, 'rev-parse', '--git-common-dir').trim()) // mismatch katmanları bunu görmez
    expect(await unsafeRepoFindings(f.repo, [])).toEqual(['git_dir:commondir'])
  })

  it('commondir katmanı 2 (git_dir:mismatch): yalnız --absolute-git-dir başka yeri gösterir', async () => {
    const f = fixture()
    const w = wrapGit(f, 'git-abs.sh', `case " $* " in *" --absolute-git-dir "*) echo /elsewhere/.git; exit 0;; esac`)
    expect(await unsafeRepoFindings(f.repo, [], w)).toEqual(['git_dir:mismatch'])
  })

  it('commondir katmanı 3 (git_dir:common_mismatch): yalnız --git-common-dir başka yeri gösterir', async () => {
    const f = fixture()
    const w = wrapGit(f, 'git-common.sh', `case " $* " in *" --git-common-dir "*) echo /elsewhere/.git; exit 0;; esac`)
    expect(await unsafeRepoFindings(f.repo, [], w)).toEqual(['git_dir:common_mismatch'])
  })
})

describe('S-22: inet_aton / IPv6 biçimleri ile bu makineyi gösteren host', () => {
  const own = ['192.0.2.10', 'fe80::1c2a:3bff:fe4d:5e6f%en0', '2001:db8::5']
  beforeEach(() => {
    ifaces.fake = own
  })
  afterAll(() => {
    ifaces.fake = null
  })
  const dec = (a: string): string => String(a.split('.').reduce((n, x) => n * 256 + Number(x), 0))

  it('IPv4 biçimleri (ssh:// ve scp benzeri): onaltılık, sekizlik, kısa, ondalık, sıfır', () => {
    const hosts = ['127.0.0.1', '127.1', '127.0.1', '0x7f.1', '0x7f.0.0.1', '0X7F.0.0.0x1', '0177.0.0.1', '0177.1', '2130706433', '0x7f000001', '017700000001', '0', '0.0', '0.0.0', '0.0.0.0', '0x0', '00', '0x', '0.0.0.0.', '127.255.255.254', '0.1.2.3']
    for (const h of hosts) {
      expect(isAllowedOriginUrl(`ssh://${h}/r`), `ssh://${h}/r`).toBe(false)
      expect(isAllowedOriginUrl(`${h}:r`), `${h}:r`).toBe(false)
      expect(isAllowedOriginUrl(`git@${h}:r`), `git@${h}:r`).toBe(false)
    }
  })

  it('S-22a: 32 bit üstü sayısal parçalar (macOS çözücüsü sarar) fail closed reddedilir; 16843009 izinli', () => {
    for (const u of ['ssh://git@6425673729/r.git', 'git@6425673729:r.git', 'ssh://0x17f000001/r', 'ssh://4294967296/r', 'ssh://040000000001/r', 'ssh://0x10000007f000001/r', 'ssh://256.1/r', 'ssh://08.1/r', 'ssh://1.2.3.4.5/r']) expect(isAllowedOriginUrl(u), u).toBe(false)
    expect(isAllowedOriginUrl('ssh://16843009/r')).toBe(true)
  })

  it('IPv6 biçimleri: ::, ::1, v4-eşlenmiş / v4-uyumlu loopback ve belirtilmemiş, bölge kimliği', () => {
    const hosts = ['::', '::1', '0:0:0:0:0:0:0:1', '::ffff:0:0', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:7f00:0001', '::ffff:0.0.0.0', '::ffff:0:1', '::127.0.0.1', '::0.0.0.0', '0000::0001', '::1%lo0']
    for (const h of hosts) {
      expect(isAllowedOriginUrl(`ssh://[${h}]/r`), `ssh://[${h}]/r`).toBe(false)
      expect(isAllowedOriginUrl(`https://[${h}]/r`), `https://[${h}]/r`).toBe(false)
    }
  })

  it('makinenin kendi arayüz adresleri (IPv4 noktalı/ondalık/onaltılık, IPv6, v4-eşlenmiş) reddedilir', () => {
    const v4 = own.filter((a) => /^\d+\.\d+\.\d+\.\d+$/.test(a))
    expect(v4.length).toBe(1)
    for (const a of v4) {
      const hex = '0x' + Number(dec(a)).toString(16)
      for (const h of [a, dec(a), hex, `::ffff:${a}`]) expect(isAllowedOriginUrl(h.includes(':') ? `ssh://[${h}]/r` : `ssh://${h}/r`), h).toBe(false)
    }
    // bölge kimlikli adres hem yazıldığı gibi hem kimliksiz: URL ayrıştırıcısı `%` biçimini zaten reddeder, listeyi kimliksiz yazım sınar
    for (const a of own.filter((x) => x.includes(':')).flatMap((x) => [x, x.replace(/%.*$/, '')])) {
      expect(isAllowedOriginUrl(`ssh://[${a}]/r`), a).toBe(false)
      expect(isAllowedOriginUrl(`https://[${a}]/r`), a).toBe(false)
    }
  })

  it('arayüz listesi her çağrıda yeniden okunur', () => {
    const first = ['ssh://192.0.2.10/r', 'ssh://[2001:db8::5]/r']
    const second = ['ssh://198.51.100.7/r', 'ssh://[2001:db8::7]/r']
    for (const u of first) expect(isAllowedOriginUrl(u), u).toBe(false)
    for (const u of second) expect(isAllowedOriginUrl(u), u).toBe(true)
    ifaces.fake = ['198.51.100.7', '2001:db8::7']
    for (const u of second) expect(isAllowedOriginUrl(u), u).toBe(false)
    for (const u of first) expect(isAllowedOriginUrl(u), u).toBe(true)
  })

  it('genel adresler ve geçersiz sayısal biçimler (ad olarak) hâlâ izinli', () => {
    for (const u of ['ssh://8.8.8.8/r', 'ssh://0x08080808/r', 'ssh://[2001:db8::1]/r', 'https://[2001:4860:4860::8888]/r', 'ssh://128.0.0.1/r', 'ssh://0xg.example/r', 'git@8.8.8.8:r', 'ssh://[::ffff:8.8.8.8]/r', 'ssh://[2::2]/r']) {
      expect(isAllowedOriginUrl(u), u).toBe(true)
    }
  })
})

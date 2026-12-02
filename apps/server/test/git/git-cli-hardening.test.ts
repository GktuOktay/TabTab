import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { GitCliExecutor, GitCliReader, UnsafeRepoConfigError } from '../../src/git/cli.js'
import { readRepoSpecs } from '../../src/git/repo-specs.js'
import { git } from './helpers.js'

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

const HARDENED = ['protocol.allow=never', 'protocol.file.allow=always', 'protocol.https.allow=always', 'protocol.ssh.allow=always', 'credential.helper=', 'core.askPass=', 'commit.gpgSign=false', 'tag.gpgSign=false', 'core.attributesFile=/dev/null']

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
  git(repo, 'remote', 'add', 'origin', bare)
  git(repo, 'push', '-q', 'origin', 'main')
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
      expect(existsSync(f.marker), existsSync(f.marker) ? readFileSync(f.marker, 'utf8') : '').toBe(false)
      expect(git(f.repo, 'rev-parse', 'main').trim()).toBe(head)
      expect(git(f.bare, 'rev-parse', 'main').trim()).toBe(remote)
      expect(git(f.repo, 'tag', '-l').trim()).toBe('')
    })
  }

  it('reddedilmeyen ama komut çalıştırabilecek anahtarlar -c ile etkisiz: gpgSign, credential.helper, askPass, attributesFile', async () => {
    const f = fixture()
    // Sahte `gpg` PATH'in başında: -c commit/tag.gpgSign=false olmasa merge commit ve tag onu çağırırdı.
    const bin = join(f.base, 'bin')
    mkdirSync(bin)
    script(join(bin, 'gpg'), f.marker)
    git(f.repo, 'config', 'commit.gpgSign', 'true')
    git(f.repo, 'config', 'tag.gpgSign', 'true')
    git(f.repo, 'config', 'credential.helper', f.evil)
    git(f.repo, 'config', 'core.askPass', f.evil)
    const attrs = join(f.base, 'attrs')
    writeFileSync(attrs, '* filter=evil\n')
    git(f.repo, 'config', 'core.attributesFile', attrs)
    const oldPath = process.env.PATH
    process.env.PATH = `${bin}:${oldPath ?? ''}`
    try {
      const ex = new GitCliExecutor()
      for (const r of [RUNS[1]!, RUNS[2]!, RUNS[0]!]) {
        const res = await ex.run({ actionId: `ok-${r.kind}`, kind: r.kind, params: r.params, repoPath: f.repo })
        expect(res.ok, `${r.kind}: ${res.output}`).toBe(true)
      }
    } finally {
      process.env.PATH = oldPath
    }
    expect(existsSync(f.marker), existsSync(f.marker) ? readFileSync(f.marker, 'utf8') : '').toBe(false)
    expect(git(f.bare, 'rev-parse', 'main').trim()).toBe(git(f.repo, 'rev-parse', 'main').trim())
  })
})

describe('AC-29 git sertleştirme', () => {
  it('hostile hooksPath/sshCommand/fsmonitor: okuma + merge + push sonrası işaret yok; her çağrıda bayraklar var', async () => {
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
    git(repo, 'remote', 'add', 'origin', bare)
    git(repo, 'checkout', '-q', '-b', 'feat')
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'feat')
    git(repo, 'checkout', '-q', 'main')
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'main ilerledi') // ff değil: merge commit

    // Hostile yapılandırma: bundan sonra yalnız TabTab çağrıları çalışır.
    const hooks = join(base, 'hooks')
    mkdirSync(hooks)
    for (const h of ['pre-commit', 'commit-msg', 'post-commit', 'post-merge', 'pre-merge-commit', 'pre-push', 'reference-transaction', 'post-checkout']) script(join(hooks, h), marker)
    const fsm = join(base, 'fsmon.sh')
    const ssh = join(base, 'ssh.sh')
    script(fsm, marker)
    script(ssh, marker)
    git(repo, 'config', 'core.hooksPath', hooks)
    git(repo, 'config', 'core.fsmonitor', fsm)
    git(repo, 'config', 'core.sshCommand', ssh)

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

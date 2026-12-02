import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { GitCliExecutor, GitCliReader } from '../../src/git/cli.js'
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
    }
    expect(git(bare, 'rev-parse', 'main').trim()).toBe(git(repo, 'rev-parse', 'main').trim())
  })
})

import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FakeGitExecutor } from '../../src/git/cli.js'
import { GitCliReader } from '../../src/git/cli.js'
import type { CiFetcher } from '../../src/git/ports.js'
import { mcpEnv, type McpEnv } from '../mcp/env.js'

// B4 test ortamı: geçici git kökü (TABTAB_GIT_ROOT), gerçek `git` ile geçici klonlar, sahte yürütücü. Gerçek uzak depoya hiçbir şey gitmez.

const GIT_ENV = { PATH: process.env.PATH ?? '', HOME: tmpdir(), GIT_AUTHOR_NAME: 'Dev', GIT_AUTHOR_EMAIL: 'dev@example.test', GIT_COMMITTER_NAME: 'Dev', GIT_COMMITTER_EMAIL: 'dev@example.test', GIT_CONFIG_NOSYSTEM: '1' }

export const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', ...args], { cwd, env: GIT_ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

export interface GitEnv extends McpEnv {
  root: string
  exec: FakeGitExecutor
  /** `root` altında yeni klon (ana dalda, verilen mesajlarla boş commit'ler). */
  repo(name: string, messages?: string[]): string
}

export async function gitEnv(ci?: CiFetcher): Promise<GitEnv> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'tabtab-gitroot-')))
  const exec = new FakeGitExecutor()
  const w = (await mcpEnv({ TABTAB_GIT_ROOT: root }, { gitExecutor: exec, gitReader: new GitCliReader(), ...(ci ? { gitCiFetcher: ci } : {}) })) as GitEnv
  w.root = root
  w.exec = exec
  w.repo = (name, messages = ['ilk commit']) => {
    const dir = join(root, name)
    mkdirSync(dir, { recursive: true })
    git(dir, 'init', '-q')
    git(dir, 'checkout', '-q', '-b', 'main')
    for (const m of messages) git(dir, 'commit', '-q', '--allow-empty', '-m', m)
    return dir
  }
  const close = w.close
  w.close = async () => {
    await close()
    rmSync(root, { recursive: true, force: true })
  }
  return w
}

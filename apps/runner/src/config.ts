import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

// Yapılandırma ortam değişkenlerinden okunur; hiçbiri gizli değildir. Token YALNIZ dosya yolundan gelir (`TABTAB_TOKEN_FILE`).

export interface RunnerConfig {
  baseUrl: string
  mcpUrl: string
  tokenFile: string
  agentId: string
  claudeBin: string
  workDir: string
  stateDir: string
  stateFile: string
  allowedTools: string[]
  runTimeoutMs: number
  maxTurns: number
}

export function loadConfig(env: NodeJS.ProcessEnv): RunnerConfig {
  const need = (k: string): string => {
    const v = env[k]
    if (!v) throw new Error(`${k} is required`)
    return v
  }
  const baseUrl = need('TABTAB_URL').replace(/\/+$/, '')
  const stateDir = env.TABTAB_RUNNER_STATE_DIR ?? join(homedir(), '.tabtab-runner')
  return {
    baseUrl,
    mcpUrl: env.TABTAB_MCP_URL ?? `${baseUrl}/mcp`,
    tokenFile: need('TABTAB_TOKEN_FILE'),
    agentId: env.TABTAB_AGENT_ID ?? 'agent',
    claudeBin: env.TABTAB_CLAUDE_BIN ?? 'claude',
    workDir: env.TABTAB_WORKDIR ?? process.cwd(),
    stateDir,
    stateFile: join(stateDir, 'state.json'),
    allowedTools: (env.TABTAB_ALLOWED_TOOLS ?? 'mcp__tabtab,Read,Grep,Glob,Edit,Write,Bash(graphify:*),Bash(git:*),Bash(npm:*)').split(',').map((s) => s.trim()).filter(Boolean),
    runTimeoutMs: Number(env.TABTAB_RUN_TIMEOUT_MIN ?? 30) * 60_000,
    maxTurns: Number(env.TABTAB_MAX_TURNS ?? 40),
  }
}

/** Token dosyasını okur; izinler gevşekse (grup/diğer okuyabiliyor) başlamayı reddeder. */
export function readTokenFile(path: string): string {
  const mode = statSync(path).mode & 0o077
  if (mode !== 0) throw new Error(`token file ${path} must not be readable by group/others (chmod 600)`)
  const t = readFileSync(path, 'utf8').trim()
  if (!/^tt_agent_[A-Za-z0-9_-]+$/.test(t)) throw new Error('token file does not contain an agent token')
  return t
}

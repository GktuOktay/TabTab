import { spawn } from 'node:child_process'
import { chmodSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ClaudeCall, ClaudeResult, ClaudeRunner, Usage } from './types.js'

// `claude -p` sarmalayıcısı. İstem stdin'den gider (argv'de görünmez). Token YALNIZ 0600 izinli, çalışma bitince silinen geçici bir
// `--mcp-config` dosyasında yaşar; ne ortam değişkenine ne günlüğe ne argv'ye yazılır.

export interface ClaudeOptions {
  bin: string
  cwd: string
  stateDir: string
  mcpUrl: string
  readToken: () => string
  allowedTools: string[]
  timeoutMs: number
  maxTurns: number
  /** Test: ek ortam (gerçek ortamın üstüne). */
  env?: Record<string, string>
}

const ZERO: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0)

/** `claude -p --output-format json` çıktısı: tek nesne ya da ileti dizisi (son `result` öğesi). */
export function parseClaudeJson(stdout: string): { ok: boolean; sessionId: string | null; text: string; usage: Usage; durationMs: number; numTurns: number } | null {
  let v: unknown
  try {
    v = JSON.parse(stdout)
  } catch {
    return null
  }
  const obj = (Array.isArray(v) ? [...v].reverse().find((x) => x && typeof x === 'object' && (x as { type?: unknown }).type === 'result') : v) as Record<string, unknown> | undefined
  if (!obj || typeof obj !== 'object') return null
  const u = (obj.usage ?? {}) as Record<string, unknown>
  return {
    ok: obj.is_error !== true,
    sessionId: typeof obj.session_id === 'string' && obj.session_id !== '' ? obj.session_id : null,
    text: typeof obj.result === 'string' ? obj.result : '',
    usage: { inputTokens: num(u.input_tokens), outputTokens: num(u.output_tokens), cacheReadTokens: num(u.cache_read_input_tokens), cacheWriteTokens: num(u.cache_creation_input_tokens) },
    durationMs: num(obj.duration_ms),
    numTurns: Math.max(num(obj.num_turns), 1),
  }
}

export function buildArgs(call: ClaudeCall, o: Pick<ClaudeOptions, 'allowedTools' | 'maxTurns'>, mcpConfigPath: string | null): string[] {
  const a = ['-p', '--output-format', 'json', '--model', call.model]
  if (call.resume) a.push('--resume', call.resume)
  a.push('--max-turns', String(call.maxTurns ?? o.maxTurns))
  if (call.withMcp && mcpConfigPath) a.push('--mcp-config', mcpConfigPath, '--strict-mcp-config', '--allowedTools', o.allowedTools.join(','))
  return a
}

export class SpawnClaude implements ClaudeRunner {
  private seq = 0
  constructor(private readonly o: ClaudeOptions) {}

  async run(call: ClaudeCall): Promise<ClaudeResult> {
    let cfg: string | null = null
    if (call.withMcp) {
      cfg = join(this.o.stateDir, `mcp-${process.pid}-${++this.seq}.json`)
      writeFileSync(cfg, JSON.stringify({ mcpServers: { tabtab: { type: 'http', url: this.o.mcpUrl, headers: { Authorization: `Bearer ${this.o.readToken()}` } } } }), { mode: 0o600 })
      chmodSync(cfg, 0o600)
    }
    try {
      return await this.exec(buildArgs(call, this.o, cfg), call.prompt)
    } finally {
      if (cfg) rmSync(cfg, { force: true })
    }
  }

  private exec(args: string[], prompt: string): Promise<ClaudeResult> {
    const started = Date.now()
    return new Promise((resolve) => {
      const child = spawn(this.o.bin, args, { cwd: this.o.cwd, env: { ...process.env, ...this.o.env }, stdio: ['pipe', 'pipe', 'pipe'] })
      let out = ''
      let err = ''
      let timedOut = false
      const kill = setTimeout(() => {
        timedOut = true
        child.kill('SIGTERM')
        setTimeout(() => child.kill('SIGKILL'), 5000).unref()
      }, this.o.timeoutMs)
      child.stdout.on('data', (d: Buffer) => {
        if (out.length < 8_000_000) out += d.toString('utf8')
      })
      child.stderr.on('data', (d: Buffer) => {
        if (err.length < 4000) err += d.toString('utf8')
      })
      const finish = (code: number | null, spawnError?: Error): void => {
        clearTimeout(kill)
        const p = spawnError ? null : parseClaudeJson(out.trim())
        const durationMs = p?.durationMs || Date.now() - started
        resolve({
          ok: !spawnError && !timedOut && code === 0 && p !== null && p.ok,
          sessionId: p?.sessionId ?? null,
          text: p?.text ?? (spawnError ? spawnError.message : err.slice(-300)),
          usage: p?.usage ?? ZERO,
          durationMs,
          numTurns: p?.numTurns ?? 1,
          timedOut,
        })
      }
      child.once('error', (e) => finish(null, e))
      child.once('close', (code) => finish(code))
      child.stdin.on('error', () => undefined)
      child.stdin.end(prompt)
    })
  }
}

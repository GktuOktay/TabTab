#!/usr/bin/env node
import { mkdirSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { HttpApi } from './api.js'
import { SpawnClaude } from './claude.js'
import { loadConfig, readTokenFile } from './config.js'
import { createLogger } from './log.js'
import { Runner } from './runner.js'
import { FileState } from './state.js'

// `tabtab-runner`: macOS `tabtab-agent` kullanıcısı olarak çalışır (deploy/host/tabtab-runner.plist.example). Token dosyadan okunur,
// ortam değişkenine konmaz ve günlüğe yazılmaz.

async function main(): Promise<void> {
  const cfg = loadConfig(process.env)
  mkdirSync(cfg.stateDir, { recursive: true, mode: 0o700 })
  readTokenFile(cfg.tokenFile) // erken doğrulama (izin + biçim)
  const readToken = (): string => readTokenFile(cfg.tokenFile)
  let known: string[] = []
  const log = createLogger((l) => process.stdout.write(`${l}\n`), () => known)
  known = [readToken()]
  const claude = new SpawnClaude({ bin: cfg.claudeBin, cwd: cfg.workDir, stateDir: cfg.stateDir, mcpUrl: cfg.mcpUrl, readToken, allowedTools: cfg.allowedTools, timeoutMs: cfg.runTimeoutMs, maxTurns: cfg.maxTurns })
  const runner = new Runner({
    api: new HttpApi(cfg.baseUrl, readToken),
    claude,
    state: new FileState(cfg.stateFile),
    log,
    agentId: cfg.agentId,
    now: () => Date.now(),
    sleep: (ms, signal) => delay(ms, undefined, { signal }).then(() => undefined, () => undefined),
  })
  const ac = new AbortController()
  for (const sig of ['SIGINT', 'SIGTERM'] as const) process.once(sig, () => ac.abort())
  log.info('runner started', { agent: cfg.agentId, url: cfg.baseUrl })
  await runner.loop(ac.signal)
  log.info('runner stopped')
}

main().catch((e: unknown) => {
  process.stderr.write(`runner failed: ${e instanceof Error ? e.message : 'unknown'}\n`)
  process.exit(1)
})

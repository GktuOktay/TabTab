import type { z } from 'zod'
import type { RunnerInbox, RunnerInboxEvent, RunnerRun, RunnerRunInput, RunnerSessionInfo, RunnerSettings } from '@tabtab/api-contract'

export type Settings = z.infer<typeof RunnerSettings>
export type InboxEvent = z.infer<typeof RunnerInboxEvent>
export type Inbox = z.infer<typeof RunnerInbox>
export type SessionInfo = z.infer<typeof RunnerSessionInfo>
export type RunInput = z.infer<typeof RunnerRunInput>
export type RunRecord = z.infer<typeof RunnerRun>

export type Model = string
export type Mode = 'resumed' | 'fresh'

/** Aynı iş kaydına ait, debounce penceresinde toplanmış olaylar. */
export interface Batch {
  itemKind: InboxEvent['itemKind']
  itemId: string
  itemKey: string
  projectId: string | null
  events: InboxEvent[]
  firstSeenMs: number
  /** Etiketler (iş kayıtları): model yönlendirmesi içindir. */
  labels: string[]
}

export interface Usage {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}

export interface ClaudeResult {
  ok: boolean
  sessionId: string | null
  text: string
  usage: Usage
  durationMs: number
  numTurns: number
  /** Süre aşımı ya da çıkış kodu ≠ 0 / `is_error`. */
  timedOut: boolean
}

export interface ClaudeCall {
  model: Model
  /** Verilirse `--resume <id>`. */
  resume?: string | undefined
  prompt: string
  /** Worker çalışması TabTab MCP ile bağlanır; triage bağlanmaz ve araç kullanamaz. */
  withMcp: boolean
  maxTurns?: number | undefined
}

export interface ClaudeRunner {
  run(call: ClaudeCall): Promise<ClaudeResult>
}

export interface TabTabApi {
  inbox(o: { cursor: string | undefined; waitSec: number; signal?: AbortSignal | undefined }): Promise<Inbox>
  recordRun(input: RunInput): Promise<RunRecord>
  /** Çalışma başladı (sohbet kutusundaki "yazıyor" göstergesi için). Yalnız olay; başarısızlık çalışmayı etkilemez. */
  runStarted(item: { itemKind: InboxEvent['itemKind']; itemId: string }): Promise<void>
}

/** 401/403: token geçersiz ya da duraklatılmış. Runner uyur ve yeniden dener; token'ı hiçbir yere yazmaz. */
export class AuthError extends Error {
  constructor(readonly status: number) {
    super(`TabTab rejected the agent token (HTTP ${status}); runner idles until it works again`)
  }
}

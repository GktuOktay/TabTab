import { Batcher } from './batcher.js'
import type { Logger } from './log.js'
import { batchNeedsTriage, canStart, decideSession, estimateTranscript, parseTriage, routeModel, totalTokens, type TriageAnswer } from './policy.js'
import { buildTriagePrompt, buildWorkerPrompt } from './prompt.js'
import type { StateStore } from './state.js'
import { AuthError, type Batch, type ClaudeResult, type ClaudeRunner, type RunInput, type SessionInfo, type Settings, type TabTabApi } from './types.js'

// Runner çekirdeği (spec-0007). Akış: long-poll gelen kutusu → iş kaydı başına debounce → kapılar (kill switch, sessiz saat, günlük sınır,
// eşzamanlılık) → opsiyonel triage → oturum kararı (resume/fresh) → `claude -p` → ölçümü sunucuya yaz. Runner YALNIZ ajan token'ının
// yapabildiğini yapar; imza/onay/CEO cevabı üretemez (sunucu yetki matrisi; bu süreçte CEO yolu yoktur).

export interface RunnerDeps {
  api: TabTabApi
  claude: ClaudeRunner
  state: StateStore
  log: Logger
  agentId: string
  now(): number
  sleep(ms: number, signal?: AbortSignal): Promise<void>
  pollWaitSec?: number
  idleMs?: number
}

export interface TickResult {
  /** Bu turda yeni görülen olay sayısı. */
  events: number
  /** Başlatılan iş kaydı çalışması. */
  handled: number
  /** Boşta nedeni: çağıran `idleMs` uyur. */
  idle: 'auth' | 'disabled' | 'quiet_hours' | 'cap_reached' | null
}

const key = (b: Pick<Batch, 'itemKind' | 'itemId'>): string => `${b.itemKind}:${b.itemId}`

export class Runner {
  private cursor: string | undefined
  private acked: string | undefined
  private settings: Settings | null = null
  private todayTokens = 0
  private readonly sessions = new Map<string, SessionInfo>()
  private readonly batcher = new Batcher()
  private readonly inFlight = new Set<string>()
  private lastGate: string | null = null

  constructor(private readonly d: RunnerDeps) {
    this.acked = d.state.load()
    this.cursor = this.acked
  }

  get pending(): number {
    return this.batcher.size
  }

  async tick(signal?: AbortSignal): Promise<TickResult> {
    const nextIn = this.batcher.nextDueIn(this.d.now(), (this.settings?.debounceMinutes ?? 10) * 60_000)
    const maxWait = this.d.pollWaitSec ?? 60
    const waitSec = nextIn === null ? maxWait : Math.max(1, Math.min(maxWait, Math.ceil(nextIn / 1000)))
    let inbox
    try {
      inbox = await this.d.api.inbox({ cursor: this.cursor, waitSec, signal })
    } catch (e) {
      if (e instanceof AuthError) {
        this.d.log.warn('token rejected (paused, revoked or expired); idling', { status: e.status })
        return { events: 0, handled: 0, idle: 'auth' }
      }
      if (signal?.aborted) return { events: 0, handled: 0, idle: null }
      this.d.log.warn('inbox poll failed; will retry', { error: e instanceof Error ? e.message : 'unknown' })
      return { events: 0, handled: 0, idle: 'auth' }
    }
    this.settings = inbox.settings
    this.todayTokens = inbox.usage.todayTokens
    if (!inbox.enabled) return { events: 0, handled: 0, idle: 'disabled' }
    this.cursor = inbox.cursor
    for (const s of inbox.sessions) this.sessions.set(`${s.itemKind}:${s.itemId}`, s)
    const events = this.batcher.add(inbox.events, this.d.now())
    const r = await this.processDue(inbox.settings)
    this.persistAck()
    return { events, handled: r.handled, idle: r.idle }
  }

  private async processDue(settings: Settings): Promise<{ handled: number; idle: TickResult['idle'] }> {
    const due = this.batcher.due(this.d.now(), settings.debounceMinutes * 60_000)
    const started: Array<Promise<void>> = []
    let idle: TickResult['idle'] = null
    for (const b of due) {
      if (this.inFlight.has(key(b))) continue
      const gate = canStart({ settings, now: new Date(this.d.now()), todayTokens: this.todayTokens, inFlight: this.inFlight.size })
      if (!gate.allowed) {
        if (gate.reason !== this.lastGate) this.d.log.info('run held', { reason: gate.reason, item: b.itemKey })
        this.lastGate = gate.reason
        if (gate.reason === 'quiet_hours' || gate.reason === 'cap_reached') idle = gate.reason
        break
      }
      this.lastGate = null
      this.inFlight.add(key(b))
      started.push(this.handle(b, settings).finally(() => this.inFlight.delete(key(b))))
    }
    await Promise.all(started)
    return { handled: started.length, idle }
  }

  private persistAck(): void {
    const earliest = this.batcher.earliestPendingAt()
    const next = earliest ? new Date(Date.parse(earliest) - 1).toISOString() : this.cursor
    if (next && (this.acked === undefined || next > this.acked)) {
      this.acked = next
      this.d.state.save(next)
    }
  }

  private async report(input: RunInput): Promise<void> {
    try {
      await this.d.api.recordRun(input)
    } catch (e) {
      this.d.log.warn('run metrics could not be recorded', { item: input.itemKey, error: e instanceof Error ? e.message : 'unknown' })
    }
  }

  private runInput(b: Batch, model: string, mode: RunInput['mode'], r: ClaudeResult, extra: Partial<RunInput> = {}): RunInput {
    return {
      itemKind: b.itemKind,
      itemId: b.itemId,
      itemKey: b.itemKey,
      model,
      mode,
      inputTokens: r.usage.inputTokens,
      outputTokens: r.usage.outputTokens,
      cacheReadTokens: r.usage.cacheReadTokens,
      cacheWriteTokens: r.usage.cacheWriteTokens,
      durationMs: r.durationMs,
      outcome: r.ok ? 'done' : r.timedOut ? 'timeout' : 'error',
      ...extra,
    }
  }

  private async triage(b: Batch, settings: Settings): Promise<TriageAnswer> {
    const r = await this.d.claude.run({ model: settings.triageModel, prompt: buildTriagePrompt(b), withMcp: false, maxTurns: 1 })
    this.todayTokens += totalTokens(r.usage)
    const ans = r.ok ? parseTriage(r.text) : { action: true, model: null }
    await this.report(this.runInput(b, settings.triageModel, 'triage', r, { outcome: !r.ok ? 'error' : ans.action ? 'done' : 'no_action' }))
    return ans
  }

  private async handle(b: Batch, settings: Settings): Promise<void> {
    // Gösterge için best-effort: başarısızlık ya da yavaşlık çalışmayı geciktirmez.
    this.d.api.runStarted({ itemKind: b.itemKind, itemId: b.itemId }).catch(() => undefined)
    try {
      let tri: TriageAnswer | null = null
      if (batchNeedsTriage(b, settings)) {
        tri = await this.triage(b, settings)
        if (!tri.action) {
          this.d.log.info('triage: no action', { item: b.itemKey })
          return
        }
      }
      const model = routeModel({ labels: b.labels, triage: tri, settings })
      const session = this.sessions.get(key(b)) ?? null
      const dec = decideSession({ session, nowMs: this.d.now(), cacheTtlMinutes: settings.cacheTtlMinutes, maxTranscriptTokens: settings.resumeMaxTranscriptTokens })
      let mode = dec.mode
      let r = await this.d.claude.run({ model, resume: mode === 'resumed' ? session!.sessionId! : undefined, prompt: buildWorkerPrompt({ agentId: this.d.agentId, batch: b, mode, session }), withMcp: true })
      this.todayTokens += totalTokens(r.usage)
      if (!r.ok && mode === 'resumed' && !r.timedOut) {
        // Oturum bulunamadı/bozuk: bir kez taze (özet + olaylar) dene; başarısız sürdürme de ölçülür.
        await this.report(this.runInput(b, model, 'resumed', r))
        mode = 'fresh'
        r = await this.d.claude.run({ model, prompt: buildWorkerPrompt({ agentId: this.d.agentId, batch: b, mode, session }), withMcp: true })
        this.todayTokens += totalTokens(r.usage)
      }
      const transcriptTokens = estimateTranscript(r.usage, r.numTurns)
      await this.report(this.runInput(b, model, mode, r, { sessionId: r.sessionId, transcriptTokens }))
      if (r.ok && r.sessionId) this.sessions.set(key(b), { itemKind: b.itemKind, itemId: b.itemId, sessionId: r.sessionId, lastUsedAt: new Date(this.d.now()).toISOString(), transcriptTokens, summary: session?.summary ?? null })
      this.d.log.info('run finished', { item: b.itemKey, model, mode, ok: r.ok, tokens: totalTokens(r.usage) })
    } finally {
      // Hata olsa da iş kaydı yeniden denenmez (sürekli token yakmayı önler); yeni olay yeni çalışma doğurur.
      this.batcher.complete(b)
    }
  }

  /** Sonsuz döngü: `signal` iptaline dek. */
  async loop(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      const r = await this.tick(signal)
      if (r.idle) await this.d.sleep(this.d.idleMs ?? 30_000, signal)
    }
  }
}

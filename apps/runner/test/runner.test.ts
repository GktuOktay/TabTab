import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { SpawnClaude, buildArgs, parseClaudeJson } from '../src/claude.js'
import { readTokenFile } from '../src/config.js'
import { createLogger, silentLogger } from '../src/log.js'
import { Runner } from '../src/runner.js'
import { FileState, MemoryState } from '../src/state.js'
import { AuthError, type ClaudeCall, type ClaudeResult, type ClaudeRunner, type Inbox, type InboxEvent, type RunInput, type SessionInfo, type Settings, type TabTabApi } from '../src/types.js'

const FAKE = join(dirname(fileURLToPath(import.meta.url)), 'fake-claude.mjs')
const T = '2026-11-18T12:00:00.000Z'
const settings = (o: Partial<Settings> = {}): Settings => ({ enabled: true, projects: [], debounceMinutes: 10, cacheTtlMinutes: 55, resumeMaxTranscriptTokens: 80_000, maxConcurrent: 1, dailyTokenCap: 1_000_000, quietStart: null, quietEnd: null, triageEnabled: false, triageModel: 'haiku', workerModel: 'sonnet', ...o })
const ev = (id: string, itemId = 'I1', over: Partial<InboxEvent> = {}): InboxEvent => ({ id, kind: 'question_answered', itemKind: 'issue', itemId, itemKey: 'SR-1', projectId: 'P', at: '2026-11-18T11:59:00.000Z', labels: [], untrusted: { title: 'T', text: '' }, ...over })
const usage = (n = 100) => ({ inputTokens: n, outputTokens: n, cacheReadTokens: n, cacheWriteTokens: n })

class FakeApi implements TabTabApi {
  cur = settings()
  runs: RunInput[] = []
  polls: Array<{ cursor: string | undefined; waitSec: number }> = []
  queue: Array<Partial<Inbox> | Error> = []
  async inbox(o: { cursor: string | undefined; waitSec: number }): Promise<Inbox> {
    this.polls.push({ cursor: o.cursor, waitSec: o.waitSec })
    const next = this.queue.shift() ?? {}
    if (next instanceof Error) throw next
    if (next.settings) this.cur = next.settings
    return { enabled: true, cursor: T, usage: { todayTokens: 0 }, events: [], sessions: [], ...next, settings: this.cur }
  }
  async recordRun(i: RunInput) {
    this.runs.push(i)
    return { ...i, id: '01J9Z3K8M6Q4W2T7V5X1B0C8DE', projectId: null, createdAt: T }
  }
  starts: Array<{ itemKind: string; itemId: string }> = []
  async runStarted(item: { itemKind: string; itemId: string }) {
    this.starts.push(item)
  }
}

class FakeClaude implements ClaudeRunner {
  calls: ClaudeCall[] = []
  results: Array<Partial<ClaudeResult>> = []
  async run(c: ClaudeCall): Promise<ClaudeResult> {
    this.calls.push(c)
    return { ok: true, sessionId: `s-${this.calls.length}`, text: '{"action":true}', usage: usage(), durationMs: 10, numTurns: 2, timedOut: false, ...(this.results.shift() ?? {}) }
  }
}

function setup(over: { now?: number } = {}) {
  const clock = { t: Date.parse(T) + (over.now ?? 0) }
  const api = new FakeApi()
  const claude = new FakeClaude()
  const state = new MemoryState()
  const r = new Runner({ api, claude, state, log: silentLogger, agentId: 'dev-a', now: () => clock.t, sleep: async () => undefined, pollWaitSec: 60 })
  return { clock, api, claude, state, r, advance: (m: number) => (clock.t += m * 60_000) }
}

describe('Runner akışı (sahte API + sahte claude)', () => {
  it('debounce: pencere dolmadan çalışmaz; dolunca aynı işin olayları TEK çalışma; ölçüm sunucuya gider', async () => {
    const { api, claude, r, advance } = setup()
    api.queue.push({ events: [ev('a')] })
    expect(await r.tick()).toMatchObject({ events: 1, handled: 0 })
    advance(4)
    api.queue.push({ events: [ev('b')] })
    expect(await r.tick()).toMatchObject({ events: 1, handled: 0 })
    expect(claude.calls).toHaveLength(0)
    advance(6) // ilk olaydan 10 dk
    expect(await r.tick()).toMatchObject({ events: 0, handled: 1 })
    expect(claude.calls).toHaveLength(1)
    expect(claude.calls[0]!.prompt.match(/question_answered/g)).toHaveLength(2)
    expect(claude.calls[0]).toMatchObject({ model: 'sonnet', withMcp: true })
    expect(claude.calls[0]!.resume).toBeUndefined()
    expect(api.runs).toHaveLength(1)
    expect(api.runs[0]).toMatchObject({ itemKind: 'issue', itemId: 'I1', mode: 'fresh', model: 'sonnet', outcome: 'done', inputTokens: 100, cacheReadTokens: 100, sessionId: 's-1' })
    expect(r.pending).toBe(0)
  })

  it('oturum anahtarı: aynı işin sorularının cevapları (subjectKey farklı) TEK çalışma; üst işin oturumu sürdürülür, istemde soru anahtarı görünür', async () => {
    const { api, claude, r, advance, clock } = setup()
    const sess: SessionInfo = { itemKind: 'issue', itemId: 'I1', sessionId: 'issue-sess', lastUsedAt: new Date(clock.t - 5 * 60_000).toISOString(), transcriptTokens: 1000, summary: null }
    api.queue.push({ events: [ev('a', 'I1', { subjectKey: 'SR-Q1' }), ev('b', 'I1', { subjectKey: 'SR-Q2' })], sessions: [sess], settings: settings({ debounceMinutes: 1 }) })
    await r.tick()
    advance(1)
    await r.tick()
    expect(claude.calls).toHaveLength(1)
    expect(claude.calls[0]).toMatchObject({ resume: 'issue-sess' })
    expect(claude.calls[0]!.prompt).toContain('[SR-Q1]')
    expect(claude.calls[0]!.prompt).toContain('[SR-Q2]')
    expect(api.runs).toHaveLength(1)
    expect(api.runs[0]).toMatchObject({ itemKind: 'issue', itemId: 'I1', mode: 'resumed' })
  })

  it('oturum anahtarı: oturum TTL dışındaysa taze başlar ve üst kaydın özeti kullanılır', async () => {
    const { api, claude, r, advance, clock } = setup()
    const sess: SessionInfo = { itemKind: 'issue', itemId: 'I1', sessionId: 'issue-sess', lastUsedAt: new Date(clock.t - 3 * 3600_000).toISOString(), transcriptTokens: 1000, summary: 'ÜST İŞ ÖZETİ' }
    api.queue.push({ events: [ev('a', 'I1', { subjectKey: 'SR-Q1' })], sessions: [sess], settings: settings({ debounceMinutes: 1 }) })
    await r.tick()
    advance(1)
    await r.tick()
    expect(claude.calls[0]!.resume).toBeUndefined()
    expect(claude.calls[0]!.prompt).toContain('ÜST İŞ ÖZETİ')
    expect(api.runs[0]).toMatchObject({ mode: 'fresh' })
  })

  it('aynı iş, TTL içinde → --resume; TTL sonrası → taze + özet', async () => {
    const { api, claude, r, advance, clock } = setup()
    const sess = (over: Partial<SessionInfo> = {}): SessionInfo => ({ itemKind: 'issue', itemId: 'I1', sessionId: 'old-sess', lastUsedAt: new Date(clock.t - 5 * 60_000).toISOString(), transcriptTokens: 1000, summary: 'ÖNCEKİ ÖZET', ...over })
    api.queue.push({ events: [ev('a')], sessions: [sess()], settings: settings({ debounceMinutes: 1 }) })
    await r.tick()
    advance(1)
    await r.tick()
    expect(claude.calls[0]).toMatchObject({ resume: 'old-sess' })
    expect(claude.calls[0]!.prompt).not.toContain('ÖNCEKİ ÖZET')
    expect(api.runs[0]).toMatchObject({ mode: 'resumed' })

    // 2 saat sonra: yeni olay; oturum son kullanımı 2 saat önce → taze, özet bağlama girer
    advance(120)
    api.queue.push({ events: [ev('b')], settings: settings({ debounceMinutes: 1 }), sessions: [sess({ lastUsedAt: new Date(clock.t - 120 * 60_000).toISOString(), sessionId: 's-1' })] })
    await r.tick()
    advance(1)
    await r.tick()
    expect(claude.calls[1]!.resume).toBeUndefined()
    expect(claude.calls[1]!.prompt).toContain('ÖNCEKİ ÖZET')
    expect(api.runs[1]).toMatchObject({ mode: 'fresh' })
  })

  it('farklı iş → yeni oturum (özet yok, resume yok)', async () => {
    const { api, claude, r, advance } = setup()
    api.queue.push({ events: [ev('a', 'I9', { itemKey: 'SR-9' })], settings: settings({ debounceMinutes: 0 }) })
    await r.tick()
    advance(0)
    expect(claude.calls[0]!.resume).toBeUndefined()
    expect(api.runs[0]).toMatchObject({ itemId: 'I9', itemKey: 'SR-9', mode: 'fresh' })
  })

  it('resume başarısızsa bir kez taze dener; ikisi de ölçülür', async () => {
    const { api, claude, r } = setup()
    claude.results.push({ ok: false, sessionId: null, usage: usage(1) })
    api.queue.push({ events: [ev('a')], settings: settings({ debounceMinutes: 0 }), sessions: [{ itemKind: 'issue', itemId: 'I1', sessionId: 'gone', lastUsedAt: new Date(Date.parse(T) - 60_000).toISOString(), transcriptTokens: 10, summary: 'S' }] })
    await r.tick()
    expect(claude.calls.map((c) => c.resume)).toEqual(['gone', undefined])
    expect(api.runs.map((x) => [x.mode, x.outcome])).toEqual([['resumed', 'error'], ['fresh', 'done']])
  })

  it('triage: eylem yok → worker hiç çalışmaz; eylem var → yönlendirilen modelle çalışır; opus etiketi triage\'ı atlar', async () => {
    const t = setup()
    t.claude.results.push({ text: '{"action":false,"model":"haiku"}' })
    t.api.queue.push({ events: [ev('a')], settings: settings({ debounceMinutes: 0, triageEnabled: true }) })
    await t.r.tick()
    expect(t.claude.calls).toHaveLength(1)
    expect(t.claude.calls[0]).toMatchObject({ model: 'haiku', withMcp: false, maxTurns: 1 })
    expect(t.api.runs.map((x) => [x.mode, x.model, x.outcome])).toEqual([['triage', 'haiku', 'no_action']])

    const u = setup()
    u.claude.results.push({ text: '{"action":true,"model":"haiku"}' })
    u.api.queue.push({ events: [ev('a')], settings: settings({ debounceMinutes: 0, triageEnabled: true }) })
    await u.r.tick()
    expect(u.claude.calls.map((c) => [c.model, c.withMcp])).toEqual([['haiku', false], ['haiku', true]])
    expect(u.api.runs.map((x) => x.mode)).toEqual(['triage', 'fresh'])

    const o = setup()
    o.api.queue.push({ events: [ev('a', 'I1', { labels: ['security'] })], settings: settings({ debounceMinutes: 0, triageEnabled: true }) })
    await o.r.tick()
    expect(o.claude.calls.map((c) => [c.model, c.withMcp])).toEqual([['opus', true]])
  })

  it('günlük sınır: dolunca çalışmaz, bekleyen korunur, imleç onaylanmaz; sınır kalkınca çalışır', async () => {
    const { api, claude, r, state } = setup()
    api.queue.push({ events: [ev('a')], settings: settings({ debounceMinutes: 0, dailyTokenCap: 10_000 }), usage: { todayTokens: 10_000 } })
    expect(await r.tick()).toMatchObject({ handled: 0, idle: 'cap_reached' })
    expect(claude.calls).toHaveLength(0)
    expect(r.pending).toBe(1)
    expect(state.value).toBe('2026-11-18T11:58:59.999Z') // en eski bekleyen olaydan hemen önce
    api.queue.push({ settings: settings({ debounceMinutes: 0, dailyTokenCap: 10_000 }), usage: { todayTokens: 100 } })
    expect(await r.tick()).toMatchObject({ handled: 1 })
    expect(r.pending).toBe(0)
  })

  it('sessiz saat ve kill switch: çalışmaz', async () => {
    const { api, claude, r, clock } = setup()
    const d = new Date(clock.t)
    const q = (h: number) => `${String(h).padStart(2, '0')}:00`
    api.queue.push({ events: [ev('a')], settings: settings({ debounceMinutes: 0, quietStart: q((d.getHours() + 23) % 24), quietEnd: q((d.getHours() + 1) % 24) }) })
    expect(await r.tick()).toMatchObject({ handled: 0, idle: 'quiet_hours' })
    api.queue.push({ settings: settings({ enabled: false }), enabled: false })
    expect(await r.tick()).toMatchObject({ handled: 0, idle: 'disabled' })
    expect(claude.calls).toHaveLength(0)
  })

  it('eşzamanlılık: maxConcurrent=1 iken aynı turda yalnız bir iş; ikincisi sonraki turda', async () => {
    const { api, claude, r } = setup()
    api.queue.push({ events: [ev('a', 'I1'), ev('b', 'I2', { itemKey: 'SR-2' })], settings: settings({ debounceMinutes: 0 }) })
    expect(await r.tick()).toMatchObject({ handled: 1 })
    expect(await r.tick()).toMatchObject({ handled: 1 })
    expect(claude.calls).toHaveLength(2)
    const c = setup()
    c.api.queue.push({ events: [ev('a', 'I1'), ev('b', 'I2', { itemKey: 'SR-2' })], settings: settings({ debounceMinutes: 0, maxConcurrent: 2 }) })
    expect(await c.r.tick()).toMatchObject({ handled: 2 })
  })

  it('token reddi (duraklatılmış): boşta kalır, çökmez; çalışma başarısız olsa da olay yeniden denenmez', async () => {
    const { api, claude, r } = setup()
    api.queue.push(new AuthError(401))
    expect(await r.tick()).toMatchObject({ idle: 'auth' })
    claude.results.push({ ok: false, sessionId: null })
    api.queue.push({ events: [ev('a')], settings: settings({ debounceMinutes: 0 }) })
    await r.tick()
    expect(api.runs[0]).toMatchObject({ outcome: 'error' })
    expect(r.pending).toBe(0)
    expect(await r.tick()).toMatchObject({ handled: 0 })
  })

  it('imleç: kalıcı onay yalnız işlenen olaylara kadar; yeniden başlatınca kayıtlı imleçle sorar', async () => {
    const { api, r, state } = setup()
    api.queue.push({ events: [ev('a')], settings: settings({ debounceMinutes: 0 }), cursor: '2026-11-18T11:59:30.000Z' })
    await r.tick()
    expect(state.value).toBe('2026-11-18T11:59:30.000Z')
    const api2 = new FakeApi()
    const r2 = new Runner({ api: api2, claude: new FakeClaude(), state, log: silentLogger, agentId: 'dev-a', now: () => Date.parse(T), sleep: async () => undefined })
    await r2.tick()
    expect(api2.polls[0]!.cursor).toBe('2026-11-18T11:59:30.000Z')
  })
})

describe('sahte `claude` ikilisiyle bütünleşme (gerçek süreç AÇILMAZ)', () => {
  const dirs: string[] = []
  afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })))
  const mk = (env: Record<string, string> = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'rn-'))
    dirs.push(dir)
    const log = join(dir, 'calls.jsonl')
    writeFileSync(log, '')
    const claude = new SpawnClaude({ bin: FAKE, cwd: dir, stateDir: dir, mcpUrl: 'http://tabtab.test/mcp', readToken: () => 'tt_agent_SECRETSECRETSECRET', allowedTools: ['mcp__tabtab', 'Read'], timeoutMs: 20_000, maxTurns: 12, env: { FAKE_CLAUDE_LOG: log, ...env } })
    const calls = () => readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as { args: string[]; stdin: string; mcp: { mode: string; hasAuthHeader: boolean; url: string } | null; tokenInEnv: boolean })
    return { dir, claude, calls }
  }

  it('worker: argv --model/--resume/--mcp-config, istem stdin\'den, MCP dosyası 0600 ve sonra silinir, token argv/ortamda yok; usage ayrıştırılır', async () => {
    const { dir, claude, calls } = mk()
    const fresh = await claude.run({ model: 'sonnet', prompt: 'PROMPT-1', withMcp: true })
    const resumed = await claude.run({ model: 'sonnet', resume: 'sess-abc', prompt: 'PROMPT-2', withMcp: true })
    expect(fresh).toMatchObject({ ok: true, durationMs: 77, numTurns: 3, usage: { inputTokens: 300, outputTokens: 400, cacheReadTokens: 1000, cacheWriteTokens: 5000 } })
    expect(resumed).toMatchObject({ ok: true, sessionId: 'sess-abc', usage: { inputTokens: 40, outputTokens: 200, cacheReadTokens: 9000, cacheWriteTokens: 300 } })
    const [c1, c2] = calls()
    expect(c1!.args).toEqual(expect.arrayContaining(['-p', '--output-format', 'json', '--model', 'sonnet', '--strict-mcp-config', '--allowedTools', 'mcp__tabtab,Read', '--max-turns', '12']))
    expect(c1!.args).not.toContain('--resume')
    expect(c2!.args.slice(c2!.args.indexOf('--resume'), c2!.args.indexOf('--resume') + 2)).toEqual(['--resume', 'sess-abc'])
    expect(c1!.stdin).toBe('PROMPT-1')
    expect(c1!.mcp).toMatchObject({ mode: '600', hasAuthHeader: true, url: 'http://tabtab.test/mcp' })
    expect(c1!.args.join(' ')).not.toContain('SECRET')
    expect(c1!.tokenInEnv).toBe(false)
    expect(readdirSync(dir).filter((f) => f.startsWith('mcp-'))).toEqual([]) // geçici yapılandırma silindi
  })

  it('triage çağrısı MCP bağlamaz ve --max-turns 1 verir', async () => {
    const { claude, calls } = mk()
    const r = await claude.run({ model: 'haiku', prompt: 'T', withMcp: false, maxTurns: 1 })
    expect(r.text).toBe('{"action":true,"model":"sonnet"}')
    expect(calls()[0]!.args).not.toContain('--mcp-config')
    expect(calls()[0]!.args).toEqual(expect.arrayContaining(['--max-turns', '1', '--model', 'haiku']))
  })

  it('sürdürme hatası: ok=false, kullanım yine okunur', async () => {
    const { claude } = mk({ FAKE_RESUME_FAIL: '1' })
    const r = await claude.run({ model: 'sonnet', resume: 'gone', prompt: 'x', withMcp: true })
    expect(r).toMatchObject({ ok: false, usage: { inputTokens: 5, outputTokens: 1 } })
  })

  it('Runner + gerçek SpawnClaude + sahte API: uçtan uca resume kararı ve ölçüm', async () => {
    const { claude, calls } = mk()
    const api = new FakeApi()
    const clock = { t: Date.parse(T) }
    const r = new Runner({ api, claude, state: new MemoryState(), log: silentLogger, agentId: 'dev-a', now: () => clock.t, sleep: async () => undefined })
    const s = settings({ debounceMinutes: 0, triageEnabled: true })
    api.queue.push({ events: [ev('a')], settings: s })
    await r.tick()
    expect(calls().map((c) => c.args[c.args.indexOf('--model') + 1])).toEqual(['haiku', 'sonnet'])
    expect(api.runs.map((x) => [x.mode, x.inputTokens, x.cacheWriteTokens])).toEqual([['triage', 120, 0], ['fresh', 300, 5000]])
    // aynı iş 5 dk sonra, sunucu oturumu bildirdi → resume
    clock.t += 5 * 60_000
    api.queue.push({ events: [ev('b')], settings: s, sessions: [{ itemKind: 'issue', itemId: 'I1', sessionId: api.runs[1]!.sessionId!, lastUsedAt: new Date(clock.t - 60_000).toISOString(), transcriptTokens: 900, summary: null }] })
    await r.tick()
    const last = calls().at(-1)!
    expect(last.args).toContain('--resume')
    expect(api.runs.at(-1)).toMatchObject({ mode: 'resumed', cacheReadTokens: 9000 })
  })
})

describe('yardımcılar ve gizlilik', () => {
  it('parseClaudeJson: nesne, dizi ve bozuk', () => {
    const o = { type: 'result', is_error: false, result: 'ok', session_id: 's', usage: { input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 4 }, duration_ms: 5, num_turns: 2 }
    expect(parseClaudeJson(JSON.stringify(o))).toMatchObject({ ok: true, sessionId: 's', usage: { inputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4 }, numTurns: 2 })
    expect(parseClaudeJson(JSON.stringify([{ type: 'system' }, o]))!.text).toBe('ok')
    expect(parseClaudeJson('garbage')).toBeNull()
    expect(parseClaudeJson(JSON.stringify({ ...o, is_error: true }))!.ok).toBe(false)
  })
  it('buildArgs: MCP yoksa --mcp-config yok', () => {
    expect(buildArgs({ model: 'haiku', prompt: '', withMcp: false }, { allowedTools: ['x'], maxTurns: 5 }, null)).toEqual(['-p', '--output-format', 'json', '--model', 'haiku', '--max-turns', '5'])
  })
  it('günlük token\'ı yazmaz (bilinen gizli değer silinir)', () => {
    const lines: string[] = []
    const log = createLogger((l) => lines.push(l), () => ['tt_agent_SECRETSECRETSECRET'])
    log.info('x tt_agent_SECRETSECRETSECRET y', { header: 'Bearer tt_agent_SECRETSECRETSECRET' })
    expect(lines.join('')).not.toContain('SECRET')
    expect(lines[0]).toContain('[redacted]')
  })
  it('token dosyası: gevşek izin reddedilir; biçim doğrulanır', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rn-tok-'))
    try {
      const f = join(dir, 'token')
      writeFileSync(f, 'tt_agent_ABC123_xyz\n')
      chmodSync(f, 0o644)
      expect(() => readTokenFile(f)).toThrow(/chmod 600/)
      chmodSync(f, 0o600)
      expect(readTokenFile(f)).toBe('tt_agent_ABC123_xyz')
      writeFileSync(f, 'not-a-token')
      expect(() => readTokenFile(f)).toThrow(/agent token/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  it('FileState: 0600 yazar, geri okur', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rn-st-'))
    try {
      mkdirSync(join(dir, 'sub'))
      const s = new FileState(join(dir, 'sub', 'state.json'))
      expect(s.load()).toBeUndefined()
      s.save('2026-11-18T12:00:00.000Z')
      expect(s.load()).toBe('2026-11-18T12:00:00.000Z')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

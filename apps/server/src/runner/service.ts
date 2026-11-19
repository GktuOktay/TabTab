import type { Principal } from '@tabtab/domain'
import type { z } from 'zod'
import type { BaselineEntry, BaselineInput, RunnerInbox, RunnerInboxEvent, RunnerMetrics, RunnerRun, RunnerRunInput, RunnerSessionInfo, RunnerSettings } from '@tabtab/api-contract'
import { notFound, validation } from '../core/errors.js'
import { Scope } from '../core/scope.js'
import type { CoreDeps } from '../core/deps.js'
import type { Written, WriteCtx } from '../core/tx.js'
import { AppError } from '../http/problem.js'

// TabTab Runner sunucu tarafı (spec-0007). Gelen kutusu yeni bir olay tablosu değil, mevcut kayıtların zaman damgalarından türetilir
// (tetikleyici yasak; servislere dokunmadan tek yerde süzülür). İmleç = ISO zaman; olay kimlikleri kararlıdır, runner tekilleştirir.
// Süzgeç: yalnız bu ajanın EYLEME dönüşebilir olayları; okuma, ajanın kendi yazdığı ve "Yaptım/Tamam" gibi onay iletileri düşer.

type Settings = z.infer<typeof RunnerSettings>
type InboxEvent = z.infer<typeof RunnerInboxEvent>
type Inbox = z.infer<typeof RunnerInbox>
type Session = z.infer<typeof RunnerSessionInfo>
type RunInput = z.infer<typeof RunnerRunInput>
type Run = z.infer<typeof RunnerRun>
type Metrics = z.infer<typeof RunnerMetrics>
type Baseline = z.infer<typeof BaselineEntry>
type BaselineIn = z.infer<typeof BaselineInput>
type ItemKind = InboxEvent['itemKind']

/** Kayıt sohbetinde CEO mesajını eyleme dönüştürecek ajan: kaydın iş sahibi (sabit tablo/sütun listesi; kullanıcı girdisi SQL'e girmez). */
const RECORD_OWNER: Record<string, string> = {
  issue: 'COALESCE(rec.assignee, rec.created_by)',
  question: 'rec.asked_by',
  spec: 'rec.created_by',
  diagram: 'rec.created_by',
  approval: 'rec.requested_by',
  document: 'rec.created_by',
  requirement: 'rec.created_by',
}

export const RUNNER_DEFAULTS: Settings = {
  enabled: false,
  projects: [],
  debounceMinutes: 10,
  cacheTtlMinutes: 55,
  resumeMaxTranscriptTokens: 80_000,
  maxConcurrent: 1,
  dailyTokenCap: 2_000_000,
  quietStart: null,
  quietEnd: null,
  triageEnabled: true,
  triageModel: 'haiku',
  workerModel: 'sonnet',
}

/** Eyleme dönüşmeyen kısa onay iletileri (yorum ve sohbet bahsi süzgeci). */
const ACKS = new Set(['yaptim', 'yaptım', 'tamam', 'tamamdir', 'tamamdır', 'ok', 'okey', 'okay', 'tesekkurler', 'teşekkürler', 'tesekkur ederim', 'sagol', 'sağol', 'done', 'thanks', 'thx', 'gorüldü', 'gordum', 'görüldü', 'gördüm', 'olur', 'peki'])
export function isAck(text: string): boolean {
  const t = text.toLocaleLowerCase('tr').replace(/@[a-z0-9-]+/g, '').replace(/[.!?,:;()\s]+/g, ' ').trim()
  return t === '' || ACKS.has(t) || /^(👍|✅|🙏)+$/u.test(t)
}

const SUMMARY_MAX_CHARS = 3200 // ≈ 800 token
const trunc = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
const dayOf = (iso: string): string => iso.slice(0, 10)
const TOTAL = (r: { input_tokens: number; output_tokens: number; cache_read_tokens: number; cache_write_tokens: number }): number => r.input_tokens + r.output_tokens + r.cache_read_tokens + r.cache_write_tokens

interface Ev {
  kind: InboxEvent['kind']
  itemKind: ItemKind
  itemId: string
  itemKey: string
  projectId: string | null
  at: string
  title: string
  text: string
  sourceId: string
}

const agentOnly = (p: Principal): Extract<Principal, { kind: 'agent' }> => {
  if (p.kind !== 'agent') throw new AppError(403, 'agent_not_allowed', 'Forbidden', 'Only agents have an inbox.')
  return p
}

export class RunnerService {
  constructor(private readonly d: CoreDeps) {}

  /** Ajan token'ının proje listesi kod ya da id içerebilir (`Scope` ile aynı kural). */
  private sees(agent: Extract<Principal, { kind: 'agent' }>, projectId: string): boolean {
    const p = this.d.db.prepare('SELECT id, code, visibility FROM project WHERE id = ?').get(projectId) as { id: string; code: string; visibility: string } | undefined
    return p !== undefined && Scope.of(agent).canSeeProject(p)
  }

  /* ---------- ayarlar ---------- */

  settings(): Settings {
    const rows = this.d.db.prepare('SELECT key, value FROM runner_setting').all() as Array<{ key: string; value: string }>
    const m = new Map(rows.map((r) => [r.key, r.value]))
    const out: Record<string, unknown> = { ...RUNNER_DEFAULTS }
    for (const k of Object.keys(RUNNER_DEFAULTS)) {
      const raw = m.get(k)
      if (raw === undefined) continue
      try {
        out[k] = JSON.parse(raw)
      } catch {
        /* bozuk değer varsayılana düşer */
      }
    }
    return out as Settings
  }

  updateSettings(ctx: WriteCtx, patch: Partial<Settings>): Written<Settings> {
    return this.d.uow.write(ctx, (tx) => {
      const before = this.settings()
      const next = { ...before, ...patch }
      if ((next.quietStart === null) !== (next.quietEnd === null)) throw validation({ path: 'quietStart', code: 'both_or_none' })
      if (patch.projects) {
        const known = new Set((this.d.db.prepare('SELECT id FROM project').all() as Array<{ id: string }>).map((r) => r.id))
        if (patch.projects.some((id) => !known.has(id))) throw validation({ path: 'projects', code: 'unknown_project' })
      }
      const up = this.d.db.prepare('INSERT INTO runner_setting (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      for (const [k, v] of Object.entries(patch)) if (v !== undefined) up.run(k, JSON.stringify(v))
      const after = this.settings()
      const kill = patch.enabled !== undefined && patch.enabled !== before.enabled
      tx.audit({ action: 'setRunnerSettings', recordType: 'runner_setting', recordId: 'settings', before: JSON.stringify(before), after: JSON.stringify(after), summary: kill ? `Runner ${after.enabled ? 'AÇILDI' : 'KAPATILDI'}` : 'Runner ayarları güncellendi' })
      return after
    })
  }

  /* ---------- gelen kutusu ---------- */

  /** Long-poll: olay varsa hemen, yoksa `waitSec` boyunca saniyede bir bakar. Kill switch kapalıysa beklemeden boş döner. */
  async inbox(p: Principal, o: { cursor?: string | undefined; waitSec: number; signal?: AbortSignal | undefined; pollMs?: number | undefined }): Promise<Inbox> {
    const agent = agentOnly(p)
    const deadline = Date.now() + o.waitSec * 1000
    const startedAt = this.d.clock.nowIso()
    const cursor = o.cursor ?? startedAt
    for (;;) {
      const settings = this.settings()
      const usage = { todayTokens: this.todayTokens() }
      const nowIso = this.d.clock.nowIso()
      if (!settings.enabled) return { enabled: false, cursor: this.safeCursor(cursor, nowIso), settings, usage, events: [], sessions: [] }
      const events = this.collect(agent, cursor, settings)
      if (events.length > 0) {
        const last = events[events.length - 1]!.at
        return { enabled: true, cursor: last, settings, usage, events, sessions: this.sessionsFor(agent.agentId, events) }
      }
      if (Date.now() >= deadline || o.signal?.aborted) return { enabled: true, cursor: this.safeCursor(cursor, nowIso), settings, usage, events: [], sessions: [] }
      await new Promise<void>((r) => {
        const t = setTimeout(r, Math.min(o.pollMs ?? 1000, Math.max(deadline - Date.now(), 1)))
        o.signal?.addEventListener('abort', () => (clearTimeout(t), r()), { once: true })
      })
    }
  }

  /** Boş yanıtta imleç: saat biraz geriye (yazma ile damga arasındaki yarış payı); olay kimlikleri yinelemeyi tekilleştirir. */
  private safeCursor(cursor: string, nowIso: string): string {
    const back = new Date(new Date(nowIso).getTime() - 2000).toISOString()
    return back > cursor ? back : cursor
  }

  collect(agent: Extract<Principal, { kind: 'agent' }>, cursor: string, settings: Settings): InboxEvent[] {
    const db = this.d.db
    const a = agent.agentId
    const enabledProjects = new Set(settings.projects)
    const allowed = (projectId: string | null): boolean => projectId !== null && enabledProjects.has(projectId) && this.sees(agent, projectId)
    const out: Ev[] = []
    const add = (e: Ev, projectless = false): void => {
      if (projectless || allowed(e.projectId)) out.push(e)
    }
    type R = { id: string; key: string; project_id: string; title: string; at: string }

    // Sorular: cevaplandı / karara dönüştü
    for (const r of db.prepare("SELECT id, key, project_id, title, updated_at AS at FROM question WHERE asked_by = ? AND status IN ('answered','converted') AND archived_at IS NULL AND updated_at > ? ORDER BY updated_at LIMIT 100").all(a, cursor) as R[])
      add({ kind: 'question_answered', itemKind: 'question', itemId: r.id, itemKey: r.key, projectId: r.project_id, at: r.at, title: r.title, text: '', sourceId: r.id })
    // Spec: CEO değişiklik istedi (açıklama bekleniyor)
    for (const r of db.prepare("SELECT id, key, project_id, title, updated_at AS at FROM spec WHERE created_by = ? AND status = 'changes_requested' AND archived_at IS NULL AND updated_at > ? ORDER BY updated_at LIMIT 100").all(a, cursor) as R[])
      add({ kind: 'clarification_requested', itemKind: 'spec', itemId: r.id, itemKey: r.key, projectId: r.project_id, at: r.at, title: r.title, text: '', sourceId: r.id })
    // İşler: bana atandı (todo) ya da alınabilir (atamasız todo, kilitsiz)
    for (const r of db.prepare("SELECT id, key, project_id, title, updated_at AS at, assignee FROM issue WHERE status = 'todo' AND paused = 0 AND archived_at IS NULL AND (assignee = ? OR assignee IS NULL) AND updated_at > ? AND NOT EXISTS (SELECT 1 FROM issue_claim c WHERE c.issue_id = issue.id AND c.released_at IS NULL) ORDER BY updated_at LIMIT 100").all(a, cursor) as Array<R & { assignee: string | null }>)
      add({ kind: r.assignee === a ? 'issue_assigned' : 'issue_available', itemKind: 'issue', itemId: r.id, itemKey: r.key, projectId: r.project_id, at: r.at, title: r.title, text: '', sourceId: r.id })
    // Onay: git eylemi/onay karara bağlandı
    for (const r of db.prepare("SELECT id, key, project_id, title, decided_at AS at, status FROM approval WHERE requested_by = ? AND status IN ('approved','rejected') AND decided_at > ? ORDER BY decided_at LIMIT 100").all(a, cursor) as Array<R & { status: string }>)
      add({ kind: 'approval_decided', itemKind: 'approval', itemId: r.id, itemKey: r.key, projectId: r.project_id, at: r.at, title: r.title, text: r.status, sourceId: r.id })
    // Diyagram: CEO işaret koydu
    for (const r of db.prepare('SELECT p.id AS pid, d.id, d.key, d.project_id, d.title, p.at FROM diagram_pin p JOIN diagram d ON d.id = p.diagram_id WHERE d.created_by = ? AND p."by" != ? AND p.at > ? ORDER BY p.at LIMIT 100').all(a, a, cursor) as Array<R & { pid: string }>)
      add({ kind: 'diagram_mark', itemKind: 'diagram', itemId: r.id, itemKey: r.key, projectId: r.project_id, at: r.at, title: r.title, text: '', sourceId: r.pid })
    // Yorumlar: ajanın işine/sorusuna/spec'ine yazılan, ajan dışı kişinin, eyleme dönüşebilir yorumu
    const comments: Array<[string, ItemKind, string]> = [
      ['issue', 'issue', 'SELECT i.id, i.key, i.project_id, i.title, c.at, c.text, c.id AS cid FROM comment c JOIN issue i ON i.id = c.record_id WHERE c.record_type = \'issue\' AND i.assignee = ? AND c.author != ? AND c.at > ? ORDER BY c.at LIMIT 100'],
      ['question', 'question', 'SELECT i.id, i.key, i.project_id, i.title, c.at, c.text, c.id AS cid FROM comment c JOIN question i ON i.id = c.record_id WHERE c.record_type = \'question\' AND i.asked_by = ? AND c.author != ? AND c.at > ? ORDER BY c.at LIMIT 100'],
      ['spec', 'spec', 'SELECT i.id, i.key, i.project_id, i.title, c.at, c.text, c.id AS cid FROM comment c JOIN spec i ON i.id = c.record_id WHERE c.record_type = \'spec\' AND i.created_by = ? AND c.author != ? AND c.at > ? ORDER BY c.at LIMIT 100'],
    ]
    for (const [, itemKind, sql] of comments)
      for (const r of db.prepare(sql).all(a, a, cursor) as Array<R & { text: string; cid: string }>) {
        if (isAck(r.text)) continue
        add({ kind: 'comment', itemKind, itemId: r.id, itemKey: r.key, projectId: r.project_id, at: r.at, title: r.title, text: r.text, sourceId: r.cid })
      }
    // Sohbet: bahsedilme ya da ajanın DM kanalı
    for (const r of db.prepare(
      `SELECT m.id AS mid, m.channel_id, m.body, m.created_at AS at, ch.kind, ch.project_id, p.code
       FROM chat_message m JOIN chat_channel ch ON ch.id = m.channel_id LEFT JOIN project p ON p.id = ch.project_id
       WHERE m.author != ? AND m.created_at > ? AND (m.mentions LIKE ? OR (ch.kind = 'dm' AND ch.agent_id = ?)) ORDER BY m.seq LIMIT 100`,
    ).all(a, cursor, `%"${a}"%`, a) as Array<{ mid: string; channel_id: string; body: string; at: string; kind: string; project_id: string | null; code: string | null }>) {
      if (isAck(r.body)) continue
      // DM kanalı projesizdir: runner açıkken ajanın kendi DM'i her zaman eyleme dönüşebilir (proje süzgeci uygulanmaz).
      add({ kind: 'chat_mention', itemKind: 'chat', itemId: r.channel_id, itemKey: r.kind === 'dm' ? `DM-${a}` : `#${r.code ?? r.channel_id.slice(-6)}`, projectId: r.project_id, at: r.at, title: '', text: r.body, sourceId: r.mid }, r.kind === 'dm')
    }

    // Kayıt sohbeti: CEO'nun kayıt kanalına yazdığı mesaj, kaydın iş sahibi ajan için eyleme dönüşebilir (oturum kayıt başına yeniden kullanılır).
    // @ajan bahsi yukarıdaki sohbet bloğunda zaten olay üretir; yinelenmesin diye atlanır.
    for (const [type, owner] of Object.entries(RECORD_OWNER)) {
      const itemKind: ItemKind = type === 'issue' || type === 'question' || type === 'spec' || type === 'diagram' || type === 'approval' ? type : 'chat'
      for (const r of db.prepare(
        `SELECT m.id AS mid, m.channel_id, m.body, m.created_at AS at, rec.id AS rid, rec.key, rec.title, rec.project_id
         FROM chat_message m JOIN chat_channel ch ON ch.id = m.channel_id JOIN ${type} rec ON rec.id = ch.record_id
         WHERE ch.kind = 'record' AND ch.record_type = ? AND m.author = 'ceo' AND m.created_at > ? AND ${owner} = ? AND m.mentions NOT LIKE ? ORDER BY m.seq LIMIT 100`,
      ).all(type, cursor, a, `%"${a}"%`) as Array<{ mid: string; channel_id: string; body: string; at: string; rid: string; key: string; title: string; project_id: string }>) {
        if (isAck(r.body)) continue
        add({ kind: 'comment', itemKind, itemId: itemKind === 'chat' ? r.channel_id : r.rid, itemKey: r.key, projectId: r.project_id, at: r.at, title: r.title, text: r.body, sourceId: r.mid })
      }
    }

    out.sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : x.sourceId < y.sourceId ? -1 : 1))
    const labelStmt = db.prepare('SELECT l.name FROM issue_label il JOIN label l ON l.id = il.label_id WHERE il.issue_id = ? ORDER BY l.name')
    return out.slice(0, 200).map((e) => ({
      id: `${e.kind}:${e.sourceId}:${e.at}`,
      kind: e.kind,
      itemKind: e.itemKind,
      itemId: e.itemId,
      itemKey: e.itemKey,
      projectId: e.projectId,
      at: e.at,
      labels: e.itemKind === 'issue' ? (labelStmt.all(e.itemId) as Array<{ name: string }>).map((l) => l.name) : [],
      untrusted: { title: trunc(e.title, 200), text: trunc(e.text, 600) },
    }))
  }

  /* ---------- oturum eşlemesi ---------- */

  private sessionsFor(agentId: string, events: InboxEvent[]): Session[] {
    const seen = new Set<string>()
    const out: Session[] = []
    const stmt = this.d.db.prepare('SELECT * FROM runner_session WHERE agent_id = ? AND item_kind = ? AND item_id = ?')
    for (const e of events) {
      const k = `${e.itemKind}:${e.itemId}`
      if (seen.has(k)) continue
      seen.add(k)
      const r = stmt.get(agentId, e.itemKind, e.itemId) as { session_id: string | null; last_used_at: string | null; transcript_tokens: number; summary: string | null } | undefined
      if (r) out.push({ itemKind: e.itemKind, itemId: e.itemId, sessionId: r.session_id, lastUsedAt: r.last_used_at, transcriptTokens: r.transcript_tokens, summary: r.summary })
    }
    return out
  }

  /** `save_work_summary`: anahtar → kayıt (ajanın erişimindeki projeler), özet ≤ 800 token (~3200 karakter). */
  saveSummary(ctx: WriteCtx, ref: string, summary: string): Written<{ itemKey: string; itemKind: ItemKind; chars: number }> {
    const agent = agentOnly(ctx.principal)
    const text = summary.trim()
    if (text.length === 0) throw validation({ path: 'summary', code: 'required' })
    if (text.length > SUMMARY_MAX_CHARS) throw validation({ path: 'summary', code: 'too_long' })
    const item = this.resolveItem(agent, ref)
    return this.d.uow.write(ctx, (tx) => {
      const now = this.d.clock.nowIso()
      this.d.db
        .prepare(
          `INSERT INTO runner_session (agent_id, item_kind, item_id, item_key, summary, summary_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(agent_id, item_kind, item_id) DO UPDATE SET summary = excluded.summary, summary_at = excluded.summary_at, updated_at = excluded.updated_at`,
        )
        .run(agent.agentId, item.kind, item.id, item.key, text, now, now)
      tx.audit({ action: 'saveWorkSummary', recordType: item.kind, recordId: item.id, summary: `${item.key} çalışma özeti kaydedildi`, payload: { chars: text.length } })
      return { itemKey: item.key, itemKind: item.kind, chars: text.length }
    })
  }

  private resolveItem(agent: Extract<Principal, { kind: 'agent' }>, ref: string): { kind: ItemKind; id: string; key: string } {
    const tables: Array<[ItemKind, string]> = [['issue', 'issue'], ['question', 'question'], ['spec', 'spec'], ['diagram', 'diagram'], ['approval', 'approval']]
    for (const [kind, table] of tables) {
      const rows = this.d.db.prepare(`SELECT id, key, project_id FROM ${table} WHERE key = ? OR id = ?`).all(ref, ref) as Array<{ id: string; key: string; project_id: string }>
      const row = rows.find((r) => this.sees(agent, r.project_id))
      if (row) return { kind, id: row.id, key: row.key }
    }
    throw notFound()
  }

  /* ---------- ölçüm ---------- */

  todayTokens(): number {
    const day = dayOf(this.d.clock.nowIso())
    const r = this.d.db
      .prepare('SELECT COALESCE(SUM(input_tokens + output_tokens + cache_read_tokens + cache_write_tokens), 0) AS t FROM runner_run WHERE substr(created_at, 1, 10) = ?')
      .get(day) as { t: number }
    return r.t
  }

  /** Runner çalışmasını kaydeder; oturum eşlemesini günceller; günlük sınır ilk aşıldığında CEO'ya bildirir. */
  recordRun(p: Principal, input: RunInput): Run {
    const agent = agentOnly(p)
    const now = this.d.clock.nowIso()
    const projectId = this.projectOf(input.itemKind, input.itemId)
    if (projectId !== null && !this.sees(agent, projectId)) throw notFound()
    const id = this.d.ids.next('rr')
    const before = this.todayTokens()
    this.d.db.exec('BEGIN IMMEDIATE')
    try {
      this.d.db
        .prepare(
          `INSERT INTO runner_run (id, agent_id, item_kind, item_id, item_key, project_id, model, mode, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, duration_ms, outcome, session_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, agent.agentId, input.itemKind, input.itemId, input.itemKey, projectId, input.model, input.mode, input.inputTokens, input.outputTokens, input.cacheReadTokens, input.cacheWriteTokens, input.durationMs, input.outcome, input.sessionId ?? null, now)
      if (input.mode !== 'triage' && input.sessionId) {
        this.d.db
          .prepare(
            `INSERT INTO runner_session (agent_id, item_kind, item_id, item_key, session_id, last_used_at, transcript_tokens, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(agent_id, item_kind, item_id) DO UPDATE SET session_id = excluded.session_id, last_used_at = excluded.last_used_at, transcript_tokens = excluded.transcript_tokens, updated_at = excluded.updated_at`,
          )
          .run(agent.agentId, input.itemKind, input.itemId, input.itemKey, input.sessionId, now, input.transcriptTokens ?? 0, now)
      }
      this.d.db.exec('COMMIT')
    } catch (e) {
      this.d.db.exec('ROLLBACK')
      throw e
    }
    this.d.events.record({ type: 'record.changed', projectId, payload: { type: 'runner_run', id } })
    const rec = this.recordOf(input.itemKind, input.itemId)
    if (rec) this.d.events.record({ type: 'runner.finished', projectId, visibility: 'internal', payload: { recordType: rec.type, recordId: rec.id } })
    const cap = this.settings().dailyTokenCap
    const total = before + TOTAL({ input_tokens: input.inputTokens, output_tokens: input.outputTokens, cache_read_tokens: input.cacheReadTokens, cache_write_tokens: input.cacheWriteTokens })
    if (before < cap && total >= cap) {
      this.d.notifications.notify({ event: 'runner_cap', title: `Runner günlük token sınırına ulaştı (${total.toLocaleString('en-US')} / ${cap.toLocaleString('en-US')})`, meta: 'Runner bugün yeni iş almaz; yarın (UTC) devam eder.', toPath: '/ajanlar' })
    }
    return { ...input, sessionId: input.sessionId ?? null, id, projectId, createdAt: now }
  }

  /** Çalışmanın bağlı olduğu kayıt (sohbet kutusu eşlemesi). Sohbet kanalı bir kayda bağlı değilse null: olay üretilmez. */
  private recordOf(kind: ItemKind, id: string): { type: string; id: string } | null {
    if (kind !== 'chat') return { type: kind, id }
    const ch = this.d.db.prepare('SELECT record_type, record_id FROM chat_channel WHERE id = ?').get(id) as { record_type: string | null; record_id: string | null } | undefined
    return ch?.record_type && ch.record_id ? { type: ch.record_type, id: ch.record_id } : null
  }

  /** Çalışma başladığında ajan bildirir (yalnız olay; kayıt yazılmaz). Kapsam ve kayıt eşlemesi `recordRun` ile aynıdır. */
  runStarted(p: Principal, input: { itemKind: ItemKind; itemId: string }): void {
    const agent = agentOnly(p)
    const projectId = this.projectOf(input.itemKind, input.itemId)
    if (projectId !== null && !this.sees(agent, projectId)) throw notFound()
    const rec = this.recordOf(input.itemKind, input.itemId)
    if (rec) this.d.events.record({ type: 'runner.started', projectId, visibility: 'internal', payload: { recordType: rec.type, recordId: rec.id } })
  }

  private projectOf(kind: ItemKind, id: string): string | null {
    const table = ({ issue: 'issue', question: 'question', spec: 'spec', diagram: 'diagram', approval: 'approval' } as Record<string, string>)[kind]
    if (table) return ((this.d.db.prepare(`SELECT project_id FROM ${table} WHERE id = ?`).get(id) as { project_id: string } | undefined)?.project_id) ?? null
    return ((this.d.db.prepare('SELECT project_id FROM chat_channel WHERE id = ?').get(id) as { project_id: string | null } | undefined)?.project_id) ?? null
  }

  metrics(days: number): Metrics {
    const db = this.d.db
    const now = this.d.clock.nowIso()
    const today = dayOf(now)
    const start = new Date(`${today}T00:00:00.000Z`)
    start.setUTCDate(start.getUTCDate() - (days - 1))
    const from = start.toISOString()
    type Row = { item_id: string; mode: string; outcome: string; input_tokens: number; output_tokens: number; cache_read_tokens: number; cache_write_tokens: number; created_at: string }
    const runs = db.prepare('SELECT item_id, mode, outcome, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, created_at FROM runner_run WHERE created_at >= ?').all(from) as Row[]
    const sum = (rs: Row[], f: (r: Row) => number): number => rs.reduce((s, r) => s + f(r), 0)
    const tokens = sum(runs, TOTAL)
    const input = sum(runs, (r) => r.input_tokens)
    const cr = sum(runs, (r) => r.cache_read_tokens)
    const cw = sum(runs, (r) => r.cache_write_tokens)
    const handled = new Set(runs.filter((r) => r.mode !== 'triage' && r.outcome === 'done').map((r) => r.item_id)).size
    const prompt = input + cr + cw
    const tokensPerItem = handled > 0 ? Math.round(tokens / handled) : null
    const byMode = (['resumed', 'fresh', 'triage'] as const).map((mode) => {
      const rs = runs.filter((r) => r.mode === mode)
      const t = sum(rs, TOTAL)
      return { mode, runs: rs.length, tokens: t, avgTokens: rs.length > 0 ? Math.round(t / rs.length) : null }
    })
    const daily: Metrics['daily'] = []
    for (let i = 0; i < days; i++) {
      const d = new Date(start)
      d.setUTCDate(d.getUTCDate() + i)
      const day = d.toISOString().slice(0, 10)
      const rs = runs.filter((r) => dayOf(r.created_at) === day)
      daily.push({ day, tokens: sum(rs, TOTAL), runs: rs.length })
    }
    const cap = this.settings().dailyTokenCap
    const todayTokens = daily[daily.length - 1]!.tokens
    const base = (db.prepare('SELECT * FROM runner_baseline WHERE day >= ? ORDER BY day, created_at, id').all(from.slice(0, 10)) as BaselineRow[]).map(toBaseline)
    const bItems = base.reduce((s, b) => s + b.items, 0)
    const bTokens = base.reduce((s, b) => s + b.inputTokens + b.outputTokens + b.cacheReadTokens + b.cacheWriteTokens, 0)
    const manual = bItems > 0 ? Math.round(bTokens / bItems) : null
    return {
      days,
      totals: { runs: runs.length, handledItems: handled, tokens, inputTokens: input, outputTokens: sum(runs, (r) => r.output_tokens), cacheReadTokens: cr, cacheWriteTokens: cw, tokensPerItem, cacheHitRatio: prompt > 0 ? cr / prompt : null },
      byMode,
      daily,
      today: { tokens: todayTokens, cap, capReached: todayTokens >= cap },
      baseline: { entries: base, items: bItems, tokens: bTokens, tokensPerItem: manual },
      comparison: { runnerTokensPerItem: tokensPerItem, manualTokensPerItem: manual, savingsRatio: tokensPerItem !== null && manual !== null && manual > 0 ? 1 - tokensPerItem / manual : null },
    }
  }

  addBaseline(ctx: WriteCtx, input: BaselineIn): Written<Baseline> {
    let usage = { i: input.inputTokens ?? 0, o: input.outputTokens ?? 0, r: input.cacheReadTokens ?? 0, w: input.cacheWriteTokens ?? 0 }
    let source: 'manual' | 'import' = 'manual'
    if (input.usageJson !== undefined) {
      const u = parseUsageJson(input.usageJson)
      if (!u) throw validation({ path: 'usageJson', code: 'invalid_usage' })
      usage = u
      source = 'import'
    }
    return this.d.uow.write(ctx, (tx) => {
      const id = this.d.ids.next('rb')
      const now = this.d.clock.nowIso()
      this.d.db.prepare('INSERT INTO runner_baseline (id, day, label, items, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, input.day, input.label, input.items, usage.i, usage.o, usage.r, usage.w, source, now)
      tx.audit({ action: 'addRunnerBaseline', recordType: 'runner_baseline', recordId: id, summary: `Elle ölçüm: ${input.label} (${usage.i + usage.o + usage.r + usage.w} token)` })
      return toBaseline(this.d.db.prepare('SELECT * FROM runner_baseline WHERE id = ?').get(id) as BaselineRow)
    })
  }
}

interface BaselineRow {
  id: string
  day: string
  label: string
  items: number
  input_tokens: number
  output_tokens: number
  cache_read_tokens: number
  cache_write_tokens: number
  source: 'manual' | 'import'
  created_at: string
}
const toBaseline = (r: BaselineRow): Baseline => ({ id: r.id, day: r.day, label: r.label, items: r.items, inputTokens: r.input_tokens, outputTokens: r.output_tokens, cacheReadTokens: r.cache_read_tokens, cacheWriteTokens: r.cache_write_tokens, source: r.source, createdAt: r.created_at })

const nonNeg = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0)

/** `claude -p --output-format json` çıktısı ya da yalnız `usage` nesnesi (tek nesne ya da nesne dizisi) → token toplamları. */
export function parseUsageJson(text: string): { i: number; o: number; r: number; w: number } | null {
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return null
  }
  const list = Array.isArray(v) ? v : [v]
  const acc = { i: 0, o: 0, r: 0, w: 0 }
  let found = false
  for (const x of list) {
    if (x === null || typeof x !== 'object') continue
    const obj = x as Record<string, unknown>
    const u = (obj.usage !== null && typeof obj.usage === 'object' ? obj.usage : obj) as Record<string, unknown>
    if (!('input_tokens' in u || 'output_tokens' in u)) continue
    found = true
    acc.i += nonNeg(u.input_tokens)
    acc.o += nonNeg(u.output_tokens)
    acc.r += nonNeg(u.cache_read_input_tokens)
    acc.w += nonNeg(u.cache_creation_input_tokens)
  }
  return found ? acc : null
}

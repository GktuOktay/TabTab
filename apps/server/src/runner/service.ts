import type { Principal } from '@tabtab/domain'
import type { z } from 'zod'
import type { BaselineEntry, BaselineInput, RunnerInbox, RunnerInboxEvent, RunnerMetrics, RunnerRun, RunnerRunInput, RunnerSessionInfo, RunnerSettings } from '@tabtab/api-contract'
import { notFound, validation } from '../core/errors.js'
import { assertProjectRowWritable, Scope } from '../core/scope.js'
import type { CoreDeps } from '../core/deps.js'
import type { Written, WriteCtx } from '../core/tx.js'
import { AppError } from '../http/problem.js'
import { questionSessionKey } from './session-key.js'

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
  /** Olay bir soruya/onaya aitse o kaydın anahtarı (oturum anahtarı başka bir kayda taşınmış olabilir). */
  subjectKey?: string
}

const agentOnly = (p: Principal): Extract<Principal, { kind: 'agent' }> => {
  if (p.kind !== 'agent') throw new AppError(403, 'agent_not_allowed', 'Forbidden', 'Only agents have an inbox.')
  return p
}

export class RunnerService {
  constructor(private readonly d: CoreDeps) {}

  /** Yazma yolu (spec-0018 K-2): kapsam dışı/yok proje 404, kapsamdaki arşivli proje 409 `project_archived`. */
  private assertWritable(agent: Extract<Principal, { kind: 'agent' }>, projectId: string): void {
    const p = this.d.db.prepare('SELECT id, code, visibility, archived_at FROM project WHERE id = ?').get(projectId) as { id: string; code: string; visibility: string; archived_at: string | null } | undefined
    if (p === undefined || !Scope.of(agent).forWriteGuard().canSeeProject(p)) throw notFound()
    assertProjectRowWritable(p)
  }

  private canWriteLookup(agent: Extract<Principal, { kind: 'agent' }>, projectId: string): boolean {
    const p = this.d.db.prepare('SELECT id, code, visibility, archived_at FROM project WHERE id = ?').get(projectId) as { id: string; code: string; visibility: string; archived_at: string | null } | undefined
    return p !== undefined && Scope.of(agent).forWriteGuard().canSeeProject(p)
  }

  /** Ajan token'ının proje listesi kod ya da id içerebilir (`Scope` ile aynı kural). */
  private sees(agent: Extract<Principal, { kind: 'agent' }>, projectId: string): boolean {
    const p = this.d.db.prepare('SELECT id, code, visibility, archived_at FROM project WHERE id = ?').get(projectId) as { id: string; code: string; visibility: string; archived_at: string | null } | undefined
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
    // LIMIT'ten ÖNCE proje süzgeci (spec-0018): etkin + ajanın görebildiği (arşivsiz) projeler; yoksa olay yok.
    const visible = settings.projects.filter((id) => this.sees(agent, id))
    if (visible.length === 0) return []
    const pj = JSON.stringify(visible)
    const P = (sql: string, col: string): string => {
      const k = sql.lastIndexOf(' ORDER BY')
      return `${sql.slice(0, k)} AND ${col} IN (SELECT value FROM json_each(?))${sql.slice(k)}`
    }
    const out: Ev[] = []
    const add = (e: Ev, projectless = false): void => {
      if (projectless || allowed(e.projectId)) out.push(e)
    }
    type R = { id: string; key: string; project_id: string; title: string; at: string }

    // Sorular: cevaplandı / karara dönüştü
    // Oturum anahtarı: sorunun üst iş kaydı / soran çalışma; yoksa soru kendisi (aynı konuşma, tek bağlam).
    type QR = R & { parent_kind: string | null; parent_id: string | null; origin_session_key: string | null }
    const qItem = (r: QR): { itemKind: ItemKind; itemId: string; itemKey: string; subjectKey?: string } => {
      const k = questionSessionKey(r)
      if (k.kind === 'question' && k.id === r.id) return { itemKind: 'question', itemId: r.id, itemKey: r.key }
      const key = this.keyOf(k.kind, k.id)
      return key ? { itemKind: k.kind, itemId: k.id, itemKey: key, subjectKey: r.key } : { itemKind: 'question', itemId: r.id, itemKey: r.key }
    }
    for (const r of db.prepare(P("SELECT id, key, project_id, title, updated_at AS at, parent_kind, parent_id, origin_session_key FROM question WHERE asked_by = ? AND status IN ('answered','converted') AND archived_at IS NULL AND updated_at > ? ORDER BY updated_at LIMIT 100", 'project_id')).all(a, cursor, pj) as QR[])
      add({ kind: 'question_answered', ...qItem(r), projectId: r.project_id, at: r.at, title: r.title, text: '', sourceId: r.id })
    // Spec: CEO değişiklik istedi (açıklama bekleniyor)
    for (const r of db.prepare(P("SELECT id, key, project_id, title, updated_at AS at FROM spec WHERE created_by = ? AND status = 'changes_requested' AND archived_at IS NULL AND updated_at > ? ORDER BY updated_at LIMIT 100", 'project_id')).all(a, cursor, pj) as R[])
      add({ kind: 'clarification_requested', itemKind: 'spec', itemId: r.id, itemKey: r.key, projectId: r.project_id, at: r.at, title: r.title, text: '', sourceId: r.id })
    // Soru: CEO cevap yerine netleştirme (karşı soru) istedi; metin son CEO yorumudur
    for (const r of db.prepare(P("SELECT q.id, q.key, q.project_id, q.title, q.updated_at AS at, q.parent_kind, q.parent_id, q.origin_session_key, COALESCE((SELECT c.text FROM comment c WHERE c.record_type = 'question' AND c.record_id = q.id AND c.author = 'ceo' ORDER BY c.at DESC, c.id DESC LIMIT 1), '') AS text FROM question q WHERE q.asked_by = ? AND q.status = 'open' AND q.clarification = 1 AND q.archived_at IS NULL AND q.updated_at > ? ORDER BY q.updated_at LIMIT 100", 'q.project_id')).all(a, cursor, pj) as Array<QR & { text: string }>)
      add({ kind: 'clarification_requested', ...qItem(r), projectId: r.project_id, at: r.at, title: r.title, text: r.text, sourceId: r.id })
    // İşler: bana atandı (todo) ya da alınabilir (atamasız todo, kilitsiz)
    for (const r of db.prepare(P("SELECT id, key, project_id, title, updated_at AS at, assignee FROM issue WHERE status = 'todo' AND paused = 0 AND archived_at IS NULL AND (assignee = ? OR assignee IS NULL) AND updated_at > ? AND NOT EXISTS (SELECT 1 FROM issue_claim c WHERE c.issue_id = issue.id AND c.released_at IS NULL) ORDER BY updated_at LIMIT 100", 'project_id')).all(a, cursor, pj) as Array<R & { assignee: string | null }>)
      add({ kind: r.assignee === a ? 'issue_assigned' : 'issue_available', itemKind: 'issue', itemId: r.id, itemKey: r.key, projectId: r.project_id, at: r.at, title: r.title, text: '', sourceId: r.id })
    // Onay: git eylemi/onay karara bağlandı
    for (const r of db.prepare(P("SELECT id, key, project_id, title, decided_at AS at, status, spec_id FROM approval WHERE requested_by = ? AND status IN ('approved','rejected') AND decided_at > ? ORDER BY decided_at LIMIT 100", 'project_id')).all(a, cursor, pj) as Array<R & { status: string; spec_id: string | null }>) {
      // Spec'e bağlı onay, spec'in konuşmasında işlenir.
      const specKey = r.spec_id ? this.keyOf('spec', r.spec_id) : null
      add(specKey ? { kind: 'approval_decided', itemKind: 'spec', itemId: r.spec_id!, itemKey: specKey, subjectKey: r.key, projectId: r.project_id, at: r.at, title: r.title, text: r.status, sourceId: r.id } : { kind: 'approval_decided', itemKind: 'approval', itemId: r.id, itemKey: r.key, projectId: r.project_id, at: r.at, title: r.title, text: r.status, sourceId: r.id })
    }
    // Diyagram: CEO işaret koydu
    for (const r of db.prepare(P('SELECT p.id AS pid, d.id, d.key, d.project_id, d.title, p.at FROM diagram_pin p JOIN diagram d ON d.id = p.diagram_id WHERE d.created_by = ? AND p."by" != ? AND p.at > ? ORDER BY p.at LIMIT 100', 'd.project_id')).all(a, a, cursor, pj) as Array<R & { pid: string }>)
      add({ kind: 'diagram_mark', itemKind: 'diagram', itemId: r.id, itemKey: r.key, projectId: r.project_id, at: r.at, title: r.title, text: '', sourceId: r.pid })
    // Yorumlar: ajanın işine/sorusuna/spec'ine yazılan, ajan dışı kişinin, eyleme dönüşebilir yorumu
    const comments: Array<[string, ItemKind, string]> = [
      ['issue', 'issue', 'SELECT i.id, i.key, i.project_id, i.title, c.at, c.text, c.id AS cid FROM comment c JOIN issue i ON i.id = c.record_id WHERE c.record_type = \'issue\' AND i.assignee = ? AND c.author != ? AND c.at > ? ORDER BY c.at LIMIT 100'],
      ['question', 'question', 'SELECT i.id, i.key, i.project_id, i.title, i.parent_kind, i.parent_id, i.origin_session_key, c.at, c.text, c.id AS cid FROM comment c JOIN question i ON i.id = c.record_id WHERE c.record_type = \'question\' AND NOT (i.status = \'open\' AND i.clarification = 1) AND i.asked_by = ? AND c.author != ? AND c.at > ? ORDER BY c.at LIMIT 100'],
      ['spec', 'spec', 'SELECT i.id, i.key, i.project_id, i.title, c.at, c.text, c.id AS cid FROM comment c JOIN spec i ON i.id = c.record_id WHERE c.record_type = \'spec\' AND i.created_by = ? AND c.author != ? AND c.at > ? ORDER BY c.at LIMIT 100'],
    ]
    for (const [, itemKind, sql] of comments)
      for (const r of db.prepare(P(sql, 'i.project_id')).all(a, a, cursor, pj) as Array<QR & { text: string; cid: string }>) {
        if (isAck(r.text)) continue
        add({ kind: 'comment', ...(itemKind === 'question' ? qItem(r) : { itemKind, itemId: r.id, itemKey: r.key }), projectId: r.project_id, at: r.at, title: r.title, text: r.text, sourceId: r.cid })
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
      ...(e.subjectKey ? { subjectKey: e.subjectKey } : {}),
      untrusted: { title: trunc(e.title, 200), text: trunc(e.text, 600) },
    }))
  }

  /* ---------- oturum eşlemesi ---------- */

  /** Kayıt anahtarı (issue/spec/diagram/approval); kayıt yoksa null. */
  private keyOf(kind: string, id: string): string | null {
    if (!['issue', 'spec', 'diagram', 'approval', 'question'].includes(kind)) return null
    return ((this.d.db.prepare(`SELECT key FROM ${kind} WHERE id = ?`).get(id) as { key: string } | undefined)?.key) ?? null
  }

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
      this.assertWritable(agent, item.projectId)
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

  private resolveItem(agent: Extract<Principal, { kind: 'agent' }>, ref: string): { kind: ItemKind; id: string; key: string; projectId: string } {
    const tables: Array<[ItemKind, string]> = [['issue', 'issue'], ['question', 'question'], ['spec', 'spec'], ['diagram', 'diagram'], ['approval', 'approval']]
    for (const [kind, table] of tables) {
      const rows = this.d.db.prepare(`SELECT id, key, project_id FROM ${table} WHERE key = ? OR id = ?`).all(ref, ref) as Array<{ id: string; key: string; project_id: string }>
      // Yazma yolu: arşivli proje de bulunur (belirteç kapsamındaki ajan 409 project_archived alır); kapsam dışı hâlâ 404.
      const row = rows.find((r) => this.canWriteLookup(agent, r.project_id))
      if (row) return { kind, id: row.id, key: row.key, projectId: row.project_id }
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
    if (projectId !== null) this.assertWritable(agent, projectId)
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
      if (input.mode !== 'triage' || input.outcome === 'no_action') this.d.db.prepare('DELETE FROM runner_active WHERE agent_id = ?').run(agent.agentId)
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

  /** Çalışmanın bağlı olduğu kayıt (kayıt türü = iş türü). */
  private recordOf(kind: ItemKind, id: string): { type: string; id: string } | null {
    return { type: kind, id }
  }

  /** Çalışma başladığında ajan bildirir (yalnız olay; kayıt yazılmaz). Kapsam ve kayıt eşlemesi `recordRun` ile aynıdır. */
  runStarted(p: Principal, input: { itemKind: ItemKind; itemId: string }): void {
    const agent = agentOnly(p)
    const projectId = this.projectOf(input.itemKind, input.itemId)
    if (projectId !== null) this.assertWritable(agent, projectId)
    // Çalışan iş: bu sırada ajan soru açarsa kaynak oturum buradan bulunur (spec-0007 §5).
    this.d.db
      .prepare('INSERT INTO runner_active (agent_id, item_kind, item_id, started_at) VALUES (?, ?, ?, ?) ON CONFLICT(agent_id) DO UPDATE SET item_kind = excluded.item_kind, item_id = excluded.item_id, started_at = excluded.started_at')
      .run(agent.agentId, input.itemKind, input.itemId, this.d.clock.nowIso())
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

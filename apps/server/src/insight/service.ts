import { namedScopeAsync } from '../work/named-scope.js'
import type { z } from 'zod'
import type { AgentScorecardList, DecisionTimeline, DecisionTimelineQuery } from '@tabtab/api-contract'
import type { Principal } from '@tabtab/domain'
import type { CoreDeps } from '../core/deps.js'
import { asAsync, asyncOf, type AsyncDb } from '../db/async.js'
import { notFound } from '../core/errors.js'

// WP-19: karar zaman çizelgesi (F-74) ve ajan karnesi (F-106). Yeni tablo yok: mevcut kayıt, denetim ve iş alımı verilerinden
// salt okunur türetilir. Serbest metin (karar bağlamı/cevap notu) düz metin olarak döner.

type TimelineQuery = z.infer<typeof DecisionTimelineQuery>
type Timeline = z.infer<typeof DecisionTimeline>
type Scorecards = z.infer<typeof AgentScorecardList>

interface DecisionRow {
  id: string
  key: string
  title: string
  project_id: string
  status: 'accepted' | 'superseded'
  context: string
  updated_at: string
  chosen_option_id: string | null
  superseded_by: string | null
  question_id: string | null
}

const REASON_MAX = 500
const HOUR = 3_600_000
const clip = (s: string): string => (s.length > REASON_MAX ? `${s.slice(0, REASON_MAX - 1)}…` : s)
const ms = (iso: string): number => new Date(iso).getTime()
const round1 = (n: number): number => Math.round(n * 10) / 10

/** `YYYY-MM-DD` gün başı/sonu (UTC); tam an olduğu gibi. */
function bound(v: string | undefined, end: boolean): number | null {
  if (!v) return null
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? ms(`${v}T${end ? '23:59:59.999' : '00:00:00.000'}Z`) : ms(v)
}

export class InsightService {
  constructor(private readonly d: CoreDeps) {}

  private get db(): AsyncDb {
    return asyncOf(this.d.db)
  }

  timeline(p: Principal, q: TimelineQuery): Promise<Timeline> {
    return this.db.readTx(() => this.readTimeline(p, q))
  }

  private async readTimeline(p: Principal, q: TimelineQuery): Promise<Timeline> {
    const db = this.db
    const named = await namedScopeAsync(asAsync(this.d.repo), p, q.project ? [q.project] : undefined)
    const w = named.scope.where({ project: 'd.project_id', visibility: 'd.visibility' })
    const sql = ["d.archived_at IS NULL", "d.status IN ('accepted','superseded')", w.sql]
    const params: unknown[] = [...w.params]
    if (named.ids) {
      const ids = named.ids
      if (ids.length === 0) throw notFound()
      sql.push('d.project_id = ?')
      params.push(ids[0])
    }
    const rows = await db.all(`SELECT d.id, d.key, d.title, d.project_id, d.status, d.context, d.updated_at, d.chosen_option_id, d.superseded_by, d.question_id FROM decision d WHERE ${sql.join(' AND ')}`, [...params]) as DecisionRow[]

    const auditAt = async (action: string, id: string): Promise<string | null> => {
      const r = await db.get("SELECT at FROM audit_event WHERE action = ? AND record_type = 'decision' AND record_id = ? AND result = 'ok' ORDER BY seq LIMIT 1", [action, id]) as { at: string } | undefined
      return r?.at ?? null
    }
    const from = bound(q.from, false)
    const to = bound(q.to, true)

    const items = (await Promise.all(rows
      .map(async (r) => {
        const decidedAt = await auditAt('acceptDecision', r.id) ?? r.updated_at
        const successor = r.superseded_by ? (await db.get('SELECT id, key, context FROM decision WHERE id = ?', [r.superseded_by]) as { id: string; key: string; context: string } | undefined) : undefined
        const answer = r.question_id ? (await db.get('SELECT custom, comment FROM question_answer WHERE question_id = ?', [r.question_id]) as { custom: string | null; comment: string | null } | undefined) : undefined
        const reason = [answer?.custom, answer?.comment].filter(Boolean).join(' · ') || r.context
        const chosen = r.chosen_option_id ? (await db.get('SELECT label FROM decision_option WHERE id = ?', [r.chosen_option_id]) as { label: string } | undefined) : undefined
        const prev = await db.get('SELECT id, key FROM decision WHERE superseded_by = ? ORDER BY key LIMIT 1', [r.id]) as { id: string; key: string } | undefined
        const qr = r.question_id ? (await db.get('SELECT id, key FROM question WHERE id = ?', [r.question_id]) as { id: string; key: string } | undefined) : undefined
        const specs = await db.all('SELECT id, key FROM spec WHERE decision_id = ? AND archived_at IS NULL ORDER BY key', [r.id]) as Array<{ id: string; key: string }>
        return {
          id: r.id,
          key: r.key,
          title: r.title,
          projectId: r.project_id,
          status: r.status,
          decidedAt,
          reason: clip(reason),
          chosenLabel: chosen?.label ?? null,
          question: qr ?? null,
          supersededBy: successor ? { id: successor.id, key: successor.key } : null,
          supersededAt: r.status === 'superseded' ? (await auditAt('supersedeDecision', r.id) ?? r.updated_at) : null,
          supersededReason: successor ? clip(successor.context) : null,
          supersedes: prev ?? null,
          specs,
        }
      })))
      .filter((i) => (from === null || ms(i.decidedAt) >= from) && (to === null || ms(i.decidedAt) <= to))
      .sort((a, b) => (a.decidedAt < b.decidedAt ? 1 : a.decidedAt > b.decidedAt ? -1 : a.key < b.key ? 1 : -1))
    return { items: items.slice(0, q.limit), total: items.length }
  }

  scorecards(days: number): Promise<Scorecards> {
    return this.db.readTx(() => this.readScorecards(days))
  }

  private async readScorecards(days: number): Promise<Scorecards> {
    const db = this.db
    const since = new Date(ms(this.d.clock.nowIso()) - days * 24 * HOUR).toISOString()
    const agents = await db.all('SELECT id, display_name, paused_at FROM agent ORDER BY id') as Array<{ id: string; display_name: string; paused_at: string | null }>
    const items = await Promise.all(agents.map(async (a) => {
      const completed = (await db.get(`SELECT COUNT(DISTINCT issue_id) AS c FROM issue_activity WHERE actor = ? AND kind = 'updated' AND field = 'status' AND "to" = 'done' AND at >= ?`, [a.id, since]) as { c: number }).c
      const claims = await db.all('SELECT claimed_at, released_at, release_reason FROM issue_claim WHERE agent_id = ? AND claimed_at >= ?', [a.id, since]) as Array<{ claimed_at: string; released_at: string | null; release_reason: string | null }>
      const released = claims.filter((c) => c.release_reason === 'released' && c.released_at)
      const cycle = released.length ? released.reduce((s, c) => s + (ms(c.released_at!) - ms(c.claimed_at)), 0) / released.length / HOUR : null
      const qs = await db.all('SELECT q.created_at AS created_at, a.at AS answered_at FROM question q LEFT JOIN question_answer a ON a.question_id = q.id WHERE q.asked_by = ? AND q.created_at >= ?', [a.id, since]) as Array<{ created_at: string; answered_at: string | null }>
      const answered = qs.filter((x) => x.answered_at)
      const latency = answered.length ? answered.reduce((s, x) => s + (ms(x.answered_at!) - ms(x.created_at)), 0) / answered.length / HOUR : null
      const gate = async (status: string): Promise<number> => (await db.get('SELECT COUNT(*) AS c FROM gate_result WHERE "by" = ? AND status = ? AND at >= ?', [a.id, status, since]) as { c: number }).c
      const passed = await gate('passed')
      const failed = await gate('failed')
      const rejections = (await db.get("SELECT COUNT(*) AS c FROM spec WHERE author = ? AND status IN ('rejected','changes_requested') AND updated_at >= ?", [a.id, since]) as { c: number }).c
      return {
        agentId: a.id,
        displayName: a.display_name,
        paused: a.paused_at !== null,
        completedIssues: completed,
        avgCycleHours: cycle === null ? null : round1(cycle),
        claims: { total: claims.length, released: released.length, expired: claims.filter((c) => c.release_reason === 'expired').length, forced: claims.filter((c) => c.release_reason === 'forced').length },
        questions: { asked: qs.length, answered: answered.length, avgAnswerHours: latency === null ? null : round1(latency) },
        gates: { passed, failed, passRate: passed + failed > 0 ? passed / (passed + failed) : null },
        rejections,
      }
    }))
    return { days, items }
  }
}

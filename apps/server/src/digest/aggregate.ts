import type { z } from 'zod'
import type { WeeklyDigestData } from '@tabtab/api-contract'
import { notArchivedSql } from '../core/scope.js'
import type { Db } from '../db/connection.js'
import { addDays, zonedParts, type WeekWindow } from './tz.js'

// Haftalık özet toplulaştırması: yalnız SQL COUNT/GROUP BY ve denetim kaydı + kayıt tabloları. Çıktı dahili bir rapordur (CEO), bu yüzden
// görünürlük süzgeci uygulanmaz (müşteri görünümüne ve ajana özet hiç sunulmaz; bkz. PlanningRepo). Sıralar `limit` ile kısaltılır.

export type DigestData = z.infer<typeof WeeklyDigestData>

const LIMIT_PER_GROUP = 50
const LIMIT_LIST = 100
const STALE_DAYS = 7
const DAY = 86_400_000

const level = (score: number): 'low' | 'medium' | 'high' => (score >= 15 ? 'high' : score >= 8 ? 'medium' : 'low')

export interface DigestInput {
  win: WeekWindow
  tz: string
  /** Üretim anı (UTC ISO). */
  now: string
}

/** Haftalık özet `Scope` kullanmaz (ham toplulaştırma); arşivli proje kaydı hiçbir bölüme girmez (spec-0018 K-3). */
const NA = notArchivedSql

export function computeDigest(db: Db, { win, tz, now }: DigestInput): DigestData {
  const from = win.from.toISOString()
  const to = win.to.toISOString()
  const nowMs = Date.parse(now)
  // Gelecek hafta: bu haftadan sonraki 7 yerel gün.
  const nextFromDay = addDays(win.toDay, 1)
  const nextToDay = addDays(win.toDay, 7)
  const nextFrom = win.to.toISOString()
  const nextTo = new Date(win.to.getTime() + 7 * DAY).toISOString()
  const z = zonedParts(new Date(now), tz)
  const todayDay = `${z.y}-${String(z.m).padStart(2, '0')}-${String(z.d).padStart(2, '0')}`

  const projects = (db.prepare('SELECT id, code, title FROM project WHERE archived_at IS NULL ORDER BY code').all() as Array<{ id: string; code: string; title: string }>).map((p) => ({ id: p.id, code: p.code, title: p.title }))

  /* ---------- Tamamlanan işler: duruma `done` geçişi, hâlâ done olanlar, proje bazında ---------- */
  const doneRows = db
    .prepare(
      `SELECT i.id, i.key, i.title, i.project_id AS projectId, MAX(a.at) AS doneAt
       FROM issue_activity a JOIN issue i ON i.id = a.issue_id
       WHERE a.kind = 'updated' AND a.field = 'status' AND a."to" = 'done' AND a.at >= ? AND a.at < ? AND i.status = 'done' AND i.archived_at IS NULL AND ${NA('i.project_id')}
       GROUP BY i.id ORDER BY i.project_id, doneAt, i.key`,
    )
    .all(from, to) as Array<{ id: string; key: string; title: string; projectId: string; doneAt: string }>
  const byProject = new Map<string, DigestData['completed']['groups'][number]>()
  for (const r of doneRows) {
    let g = byProject.get(r.projectId)
    if (!g) byProject.set(r.projectId, (g = { projectId: r.projectId, count: 0, items: [] }))
    g.count++
    if (g.items.length < LIMIT_PER_GROUP) g.items.push({ id: r.id, key: r.key, title: r.title, doneAt: r.doneAt })
  }
  const code = new Map(projects.map((p) => [p.id, p.code]))
  const groups = [...byProject.values()].sort((a, b) => (code.get(a.projectId) ?? '').localeCompare(code.get(b.projectId) ?? ''))

  /* ---------- Teslimler ---------- */
  const deliveries = (
    db
      .prepare(
        `SELECT d.id, d.key, d.title, d.project_id AS projectId, d.release_version AS version, d.updated_at AS deliveredAt FROM delivery d
         WHERE d.status = 'delivered' AND d.archived_at IS NULL AND ${NA('d.project_id')} AND d.updated_at >= ? AND d.updated_at < ? ORDER BY d.updated_at, d.key LIMIT ?`,
      )
      .all(from, to, LIMIT_LIST) as DigestData['deliveries']
  )

  /* ---------- Verilen kararlar (denetim: acceptDecision) ---------- */
  const decisions = (
    db
      .prepare(
        `SELECT d.id, d.key, d.title, d.project_id AS projectId, MIN(e.at) AS decidedAt FROM audit_event e JOIN decision d ON d.id = e.record_id
         WHERE e.action = 'acceptDecision' AND e.record_type = 'decision' AND e.result = 'ok' AND e.at >= ? AND e.at < ? AND d.archived_at IS NULL AND ${NA('d.project_id')}
         GROUP BY d.id ORDER BY decidedAt, d.key LIMIT ?`,
      )
      .all(from, to, LIMIT_LIST) as DigestData['decisions']
  )

  /* ---------- İmzalanan spec'ler ---------- */
  const signedSpecs = (
    db
      .prepare(
        `SELECT s.id, s.key, s.title, s.project_id AS projectId, MAX(g.at) AS signedAt FROM signature g JOIN spec s ON s.id = g.spec_id
         WHERE g.revoked_at IS NULL AND g.at >= ? AND g.at < ? AND s.archived_at IS NULL AND ${NA('s.project_id')} GROUP BY s.id ORDER BY signedAt, s.key LIMIT ?`,
      )
      .all(from, to, LIMIT_LIST) as DigestData['signedSpecs']
  )

  /* ---------- Bekleyen sorular ve onaylar (üretim anı itibarıyla) ---------- */
  const oldest = (sql: string): DigestData['waiting']['questions']['oldest'] =>
    (db.prepare(sql).get() as DigestData['waiting']['questions']['oldest'] | undefined) ?? null
  const qCount = (db.prepare(`SELECT COUNT(*) AS c FROM question WHERE status = 'open' AND archived_at IS NULL AND ${NA('project_id')}`).get() as { c: number }).c
  const aRow = db.prepare(`SELECT COUNT(*) AS c, COALESCE(SUM(type = 'imza'), 0) AS s FROM approval WHERE status = 'pending' AND archived_at IS NULL AND ${NA('project_id')}`).get() as { c: number; s: number }
  const waiting = {
    questions: {
      count: qCount,
      oldest: oldest(`SELECT id, key, title, project_id AS projectId, created_at AS createdAt FROM question WHERE status = 'open' AND archived_at IS NULL AND ${NA('project_id')} ORDER BY created_at, id LIMIT 1`),
    },
    approvals: {
      count: aRow.c,
      signatures: aRow.s,
      oldest: oldest(`SELECT id, key, title, project_id AS projectId, created_at AS createdAt FROM approval WHERE status = 'pending' AND archived_at IS NULL AND ${NA('project_id')} ORDER BY created_at, id LIMIT 1`),
    },
  }

  /* ---------- Takılan / engelli işler ---------- */
  const staleBefore = new Date(nowMs - STALE_DAYS * DAY).toISOString()
  const stuckRows = db
    .prepare(
      `SELECT i.id, i.key, i.title, i.project_id AS projectId, i.status,
              CASE WHEN i.status = 'blocked' THEN COALESCE((SELECT MAX(a.at) FROM issue_activity a WHERE a.issue_id = i.id AND a.kind = 'updated' AND a.field = 'status' AND a."to" = 'blocked'), i.updated_at) ELSE i.updated_at END AS since
       FROM issue i WHERE i.archived_at IS NULL AND ${NA('i.project_id')} AND (i.status = 'blocked' OR (i.status IN ('doing','review') AND i.updated_at < ?))
       ORDER BY since, i.key LIMIT ?`,
    )
    .all(staleBefore, LIMIT_LIST) as Array<{ id: string; key: string; title: string; projectId: string; status: string; since: string }>
  const stuck = stuckRows.map((r) => ({ id: r.id, key: r.key, title: r.title, projectId: r.projectId, reason: r.status === 'blocked' ? ('blocked' as const) : ('stale' as const), since: r.since, days: Math.max(0, Math.floor((nowMs - Date.parse(r.since)) / DAY)) }))

  /* ---------- Risk değişimleri ---------- */
  const risks = (
    db
      .prepare(
        `SELECT r.id, r.key, r.title, r.project_id AS projectId, r.status, r.probability * r.impact AS score, CASE WHEN r.created_at >= ? THEN 'new' ELSE 'changed' END AS change
         FROM risk r WHERE r.archived_at IS NULL AND ${NA('r.project_id')} AND ((r.created_at >= ? AND r.created_at < ?) OR (r.updated_at >= ? AND r.updated_at < ?))
         ORDER BY score DESC, r.key LIMIT ?`,
      )
      .all(from, from, to, from, to, LIMIT_LIST) as Array<{ id: string; key: string; title: string; projectId: string; status: string; score: number; change: 'new' | 'changed' }>
  ).map((r) => ({ ...r, level: level(r.score) }))

  /* ---------- Ajan özeti ---------- */
  const agents = (db.prepare('SELECT id, display_name AS displayName FROM agent ORDER BY id').all() as Array<{ id: string; displayName: string }>).map((a) => {
    const completed = (db.prepare(`SELECT COUNT(DISTINCT issue_id) AS c FROM issue_activity WHERE actor = ? AND kind = 'updated' AND field = 'status' AND "to" = 'done' AND at >= ? AND at < ?`).get(a.id, from, to) as { c: number }).c
    const asked = (db.prepare('SELECT COUNT(*) AS c FROM question WHERE asked_by = ? AND created_at >= ? AND created_at < ?').get(a.id, from, to) as { c: number }).c
    const t = db.prepare('SELECT COUNT(*) AS runs, COALESCE(SUM(input_tokens), 0) AS i, COALESCE(SUM(output_tokens), 0) AS o FROM runner_run WHERE agent_id = ? AND created_at >= ? AND created_at < ?').get(a.id, from, to) as { runs: number; i: number; o: number }
    return { agentId: a.id, displayName: a.displayName, completed, questionsAsked: asked, tokens: t.runs > 0 ? { runs: t.runs, inputTokens: t.i, outputTokens: t.o } : null }
  })

  /* ---------- Gelecek hafta ---------- */
  const nextIssues = db
    .prepare(
      `SELECT i.id, i.key, i.title, i.project_id AS projectId, i.due FROM issue i
       WHERE i.archived_at IS NULL AND ${NA('i.project_id')} AND i.status NOT IN ('done','canceled') AND i.due IS NOT NULL AND i.due >= ? AND i.due <= ? ORDER BY i.due, i.key LIMIT ?`,
    )
    .all(nextFromDay, nextToDay, LIMIT_LIST) as DigestData['nextWeek']['issues']
  // Geciken: üretim anında (hafta bitmişse haftanın sonunda) vadesi geçmiş açık işler.
  const cutoff = nowMs < win.to.getTime() ? todayDay : nextFromDay
  const overdue = (db.prepare(`SELECT COUNT(*) AS c FROM issue WHERE archived_at IS NULL AND ${NA('project_id')} AND status NOT IN ('done','canceled') AND due IS NOT NULL AND due < ?`).get(cutoff) as { c: number }).c

  return {
    version: 1,
    week: win.key as DigestData['week'],
    timezone: tz,
    from,
    to,
    generatedAt: now,
    partial: nowMs < win.to.getTime(),
    projects,
    completed: { total: doneRows.length, groups },
    deliveries,
    decisions,
    signedSpecs,
    waiting,
    stuck,
    risks,
    agents,
    nextWeek: { from: nextFrom, to: nextTo, overdue, issues: nextIssues },
  }
}

/** Pano kartı: tam özeti üretmeden canlı sayılar (aynı sorgular). */
export function countsOf(d: DigestData) {
  return { completed: d.completed.total, decisions: d.decisions.length, signedSpecs: d.signedSpecs.length, deliveries: d.deliveries.length, waiting: d.waiting.questions.count + d.waiting.approvals.count }
}

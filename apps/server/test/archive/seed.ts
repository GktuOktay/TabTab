import type { WorkEnv } from '../work/env.js'

// Arşiv testleri için ortak tohum yardımcıları (ham SQL: HTTP yolları başka paketlerin işi).
const NOW = '2026-12-01T10:00:00.000Z'
let n = 0
const next = (p: string): string => `${p}${++n}`

export function seedQuestion(w: WorkEnv, projectId: string, status = 'open'): string {
  const id = next('qa')
  w.env.db.prepare("INSERT INTO question (id, key, project_id, title, status, created_at, updated_at, created_by, asked_by) VALUES (?, ?, ?, 'S', ?, ?, ?, 'ceo', 'ceo')").run(id, `QK-${id}`, projectId, status, NOW, NOW)
  return id
}

export function seedApproval(w: WorkEnv, projectId: string, status = 'pending'): string {
  const id = next('ap')
  w.env.db.prepare("INSERT INTO approval (id, key, project_id, title, status, type, created_at, updated_at, created_by, requested_by) VALUES (?, ?, ?, 'O', ?, 'deploy', ?, ?, 'ceo', 'ceo')").run(id, `AK-${id}`, projectId, status, NOW, NOW)
  return id
}

export function seedSpec(w: WorkEnv, projectId: string, status = 'awaiting_signature'): string {
  const id = next('sp')
  w.env.db.prepare("INSERT INTO spec (id, key, project_id, title, status, created_at, updated_at, created_by, lane, author) VALUES (?, ?, ?, 'Sp', ?, ?, ?, 'ceo', 1, 'ceo')").run(id, `SK-${id}`, projectId, status, NOW, NOW)
  return id
}

/** Etkin kira (`released_at` NULL); ajan `w.agent(...)` ile açılmış olmalı. */
export function seedClaim(w: WorkEnv, issueId: string, agentId: string, released?: { at: string; reason: 'released' | 'expired' | 'forced' }): string {
  const id = next('cl')
  w.env.db
    .prepare('INSERT INTO issue_claim (id, issue_id, agent_id, claimed_at, heartbeat_at, expires_at, ttl_seconds, released_at, release_reason) VALUES (?, ?, ?, ?, ?, ?, 900, ?, ?)')
    .run(id, issueId, agentId, NOW, NOW, '2099-01-01T00:00:00.000Z', released?.at ?? null, released?.reason ?? null)
  return id
}

export const countRows = (w: WorkEnv, table: string, where = '1=1', ...args: unknown[]): number => (w.env.db.prepare(`SELECT COUNT(*) c FROM ${table} WHERE ${where}`).get(...args) as { c: number }).c

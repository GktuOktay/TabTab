import type Database from 'better-sqlite3'
import { notArchivedSql } from '../core/scope.js'

// Oturum anahtarı (spec-0007 §5): CEO cevabı, soruyu soran konuşmayla AYNI Claude oturumunda işlenir. Anahtar = bir iş kaydı
// (`kind:id`). Soru için sıra: üst iş kaydı (issue/spec/diagram) -> soruyu soran çalışmanın anahtarı -> sorunun kendisi.

export type SessionKind = 'issue' | 'question' | 'spec' | 'diagram' | 'approval'
export interface SessionKey {
  kind: SessionKind
  id: string
}

const ACTIVE_KINDS = ['issue', 'spec', 'diagram', 'approval', 'question']

/** Kaydın projesi arşivli mi (kayıt yoksa hayır). */
function archivedRecord(db: Database.Database, kind: string, id: string): boolean {
  return db.prepare(`SELECT 1 FROM ${kind} WHERE id = ? AND NOT ${notArchivedSql('project_id')}`).get(id) !== undefined
}

/** Çalışma kaydı bu süreden eskiyse (runner çökmüş olabilir) kaynak oturum sayılmaz. */
const ACTIVE_MAX_MS = 6 * 3600_000

export interface QuestionKeyRow {
  id: string
  parent_kind?: string | null
  parent_id?: string | null
  origin_session_key?: string | null
}

export function questionSessionKey(q: QuestionKeyRow): SessionKey {
  if (q.parent_kind && q.parent_id) return { kind: q.parent_kind as SessionKind, id: q.parent_id }
  if (q.origin_session_key) {
    const i = q.origin_session_key.indexOf(':')
    if (i > 0) return { kind: q.origin_session_key.slice(0, i) as SessionKind, id: q.origin_session_key.slice(i + 1) }
  }
  return { kind: 'question', id: q.id }
}

/** Ajanın şu an çalışan runner işinin oturum anahtarı (iş bir soruysa o sorunun çözümlenmiş anahtarı); yoksa null. */
export function activeSessionKey(db: Database.Database, agentId: string, nowMs: number): SessionKey | null {
  const r = db.prepare('SELECT item_kind, item_id, started_at FROM runner_active WHERE agent_id = ?').get(agentId) as { item_kind: string; item_id: string; started_at: string } | undefined
  if (!r || nowMs - Date.parse(r.started_at) > ACTIVE_MAX_MS) return null
  // Arşivli projenin işi oturum anahtarı vermez (spec-0018 K-3): ham SQL `Scope` kullanmaz.
  if (ACTIVE_KINDS.includes(r.item_kind) && archivedRecord(db, r.item_kind, r.item_id)) return null
  if (r.item_kind === 'question') {
    const q = db.prepare('SELECT id, parent_kind, parent_id, origin_session_key FROM question WHERE id = ?').get(r.item_id) as QuestionKeyRow | undefined
    return q ? questionSessionKey(q) : null
  }
  if (!['issue', 'spec', 'diagram', 'approval'].includes(r.item_kind)) return null
  return { kind: r.item_kind as SessionKind, id: r.item_id }
}

/** Bir kaydın (issue/spec/diagram) anahtarı ya da kimliğiyle, verilen projede çözümlenmesi. */
export function resolveParent(db: Database.Database, projectId: string, ref: string): SessionKey | null {
  for (const kind of ['issue', 'spec', 'diagram'] as const) {
    const r = db.prepare(`SELECT id FROM ${kind} WHERE project_id = ? AND (id = ? OR key = ?) AND archived_at IS NULL AND ${notArchivedSql('project_id')}`).get(projectId, ref, ref) as { id: string } | undefined
    if (r) return { kind, id: r.id }
  }
  return null
}

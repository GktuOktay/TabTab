import type Database from 'better-sqlite3'
import { notArchivedSql } from '../core/scope.js'

/** Sorunun üst kaydı: bir iş kaydının (issue/spec/diagram) anahtarı ya da kimliğiyle, verilen projede çözümlenmesi. */
export function resolveParent(db: Database.Database, projectId: string, ref: string): { kind: 'issue' | 'spec' | 'diagram'; id: string } | null {
  for (const kind of ['issue', 'spec', 'diagram'] as const) {
    const r = db.prepare(`SELECT id FROM ${kind} WHERE project_id = ? AND (id = ? OR key = ?) AND archived_at IS NULL AND ${notArchivedSql('project_id')}`).get(projectId, ref, ref) as { id: string } | undefined
    if (r) return { kind, id: r.id }
  }
  return null
}

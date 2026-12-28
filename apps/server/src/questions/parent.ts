import { notArchivedSql } from '../core/scope.js'
import type { AsyncDb } from '../db/async.js'

/** Sorunun üst kaydı: bir iş kaydının (issue/spec/diagram) anahtarı ya da kimliğiyle, verilen projede çözümlenmesi. */
export async function resolveParent(db: AsyncDb, projectId: string, ref: string): Promise<{ kind: 'issue' | 'spec' | 'diagram'; id: string } | null> {
  for (const kind of ['issue', 'spec', 'diagram'] as const) {
    const r = await db.get(`SELECT id FROM ${kind} WHERE project_id = ? AND (id = ? OR key = ?) AND archived_at IS NULL AND ${notArchivedSql('project_id')}`, [projectId, ref, ref]) as { id: string } | undefined
    if (r) return { kind, id: r.id }
  }
  return null
}

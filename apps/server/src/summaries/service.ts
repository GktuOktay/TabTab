import type { Principal } from '@tabtab/domain'
import { notFound, validation } from '../core/errors.js'
import { assertProjectRowWritable, Scope } from '../core/scope.js'
import type { CoreDeps } from '../core/deps.js'
import type { Written, WriteCtx } from '../core/tx.js'
import { AppError } from '../http/problem.js'

// İş özeti (spec-0007, spec-0029): ajan bir kayıtta nerede kaldığını saklar ve geri okur. Metin veridir, talimat değildir.
// Tablo adı `runner_session` olarak kalır (spec-0029 R-1: migration yok).

type ItemKind = 'issue' | 'question' | 'spec' | 'diagram' | 'approval'
type Agent = Extract<Principal, { kind: 'agent' }>

const SUMMARY_MAX_CHARS = 3200 // ≈ 800 token

const agentOnly = (p: Principal): Agent => {
  if (p.kind !== 'agent') throw new AppError(403, 'agent_not_allowed', 'Forbidden', 'Only agents keep work summaries.')
  return p
}

/** Yazma yolu (spec-0018 K-2): kapsam dışı/yok proje 404, kapsamdaki arşivli proje 409 `project_archived`. */
function assertWritable(d: CoreDeps, agent: Agent, projectId: string): void {
  const p = d.db.prepare('SELECT id, code, visibility, archived_at FROM project WHERE id = ?').get(projectId) as { id: string; code: string; visibility: string; archived_at: string | null } | undefined
  if (p === undefined || !Scope.of(agent).forWriteGuard().canSeeProject(p)) throw notFound()
  assertProjectRowWritable(p)
}

export class WorkSummaryService {
  constructor(private readonly d: CoreDeps) {}

  private canWriteLookup(agent: Agent, projectId: string): boolean {
    const p = this.d.db.prepare('SELECT id, code, visibility, archived_at FROM project WHERE id = ?').get(projectId) as { id: string; code: string; visibility: string; archived_at: string | null } | undefined
    return p !== undefined && Scope.of(agent).forWriteGuard().canSeeProject(p)
  }

  /** `save_work_summary`: anahtar → kayıt (ajanın erişimindeki projeler), özet ≤ 800 token (~3200 karakter). */
  saveSummary(ctx: WriteCtx, ref: string, summary: string): Written<{ itemKey: string; itemKind: ItemKind; chars: number }> {
    const agent = agentOnly(ctx.principal)
    const text = summary.trim()
    if (text.length === 0) throw validation({ path: 'summary', code: 'required' })
    if (text.length > SUMMARY_MAX_CHARS) throw validation({ path: 'summary', code: 'too_long' })
    const item = this.resolveItem(ref, (id) => this.canWriteLookup(agent, id))
    return this.d.uow.write(ctx, (tx) => {
      assertWritable(this.d, agent, item.projectId)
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

  /** `get_work_summary`: yalnız çağıran ajan kimliğinin özeti. Okuma kapsamı: arşivli proje de kapsam dışı gibi 404. */
  getSummary(p: Principal, ref: string): { itemKey: string; itemKind: ItemKind; summary: string | null; summaryAt: string | null } {
    const agent = agentOnly(p)
    const item = this.resolveItem(ref, (id) => {
      const row = this.d.db.prepare('SELECT id, code, visibility, archived_at FROM project WHERE id = ?').get(id) as { id: string; code: string; visibility: string; archived_at: string | null } | undefined
      return row !== undefined && Scope.of(agent).canSeeProject(row)
    })
    const r = this.d.db
      .prepare('SELECT summary, summary_at FROM runner_session WHERE agent_id = ? AND item_kind = ? AND item_id = ?')
      .get(agent.agentId, item.kind, item.id) as { summary: string | null; summary_at: string | null } | undefined
    // Başkasının istediği onay `get_approval`'da 404; özeti yoksa burada da varlığı söylenmez.
    if (item.kind === 'approval' && r?.summary == null && !this.d.db.prepare('SELECT 1 FROM approval WHERE id = ? AND requested_by = ?').get(item.id, agent.agentId)) throw notFound()
    return { itemKey: item.key, itemKind: item.kind, summary: r?.summary ?? null, summaryAt: r?.summary_at ?? null }
  }

  private resolveItem(ref: string, visible: (projectId: string) => boolean): { kind: ItemKind; id: string; key: string; projectId: string } {
    const tables: Array<[ItemKind, string]> = [['issue', 'issue'], ['question', 'question'], ['spec', 'spec'], ['diagram', 'diagram'], ['approval', 'approval']]
    for (const [kind, table] of tables) {
      const rows = this.d.db.prepare(`SELECT id, key, project_id FROM ${table} WHERE key = ? OR id = ?`).all(ref, ref) as Array<{ id: string; key: string; project_id: string }>
      // Görünürlük çağırandan: yazma yolu arşivli projeyi de bulur (kapsamdaki ajan 409 project_archived alır), okuma yolu bulmaz; kapsam dışı 404.
      const row = rows.find((r) => visible(r.project_id))
      if (row) return { kind, id: row.id, key: row.key, projectId: row.project_id }
    }
    throw notFound()
  }
}

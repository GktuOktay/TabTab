import type { Principal } from '@tabtab/domain'
import { notFound, validation } from '../core/errors.js'
import { assertProjectRowWritable, Scope } from '../core/scope.js'
import type { CoreDeps } from '../core/deps.js'
import { type AsyncDb } from '../db/async.js'
import { jsonField } from '../db/dialect.js'
import { queuedClaim, queueRefusal, type Written, type WriteCtx } from '../core/tx.js'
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
async function assertWritable(db: AsyncDb, agent: Agent, projectId: string): Promise<void> {
  const p = await db.get('SELECT id, code, visibility, archived_at FROM project WHERE id = ?', [projectId]) as { id: string; code: string; visibility: string; archived_at: string | null } | undefined
  if (p === undefined || !Scope.of(agent).forWriteGuard().canSeeProject(p)) throw notFound()
  assertProjectRowWritable(p)
}

export class WorkSummaryService {
  constructor(private readonly d: CoreDeps) {}

  private async canWriteLookup(agent: Agent, projectId: string): Promise<boolean> {
    const p = await this.d.db.get('SELECT id, code, visibility, archived_at FROM project WHERE id = ?', [projectId]) as { id: string; code: string; visibility: string; archived_at: string | null } | undefined
    return p !== undefined && Scope.of(agent).forWriteGuard().canSeeProject(p)
  }

  /** `save_work_summary`: anahtar → kayıt (ajanın erişimindeki projeler), özet ≤ 800 token (~3200 karakter). */
  async saveSummary(ctx: WriteCtx, ref: string, summary: string): Promise<Written<{ itemKey: string; itemKind: ItemKind; chars: number }>> {
    const agent = agentOnly(ctx.principal)
    const text = summary.trim()
    if (text.length === 0) throw validation({ path: 'summary', code: 'required' })
    if (text.length > SUMMARY_MAX_CHARS) throw validation({ path: 'summary', code: 'too_long' })
    const item = await this.resolveItem(ref, (id) => this.canWriteLookup(agent, id))
    return this.d.uow.writeAsync(ctx, async (tx) => {
      await assertWritable(this.d.db, agent, item.projectId)
      // spec-0044 REQ-7: kuyruk satırı daha yeni özeti ezmez; okuma ile yazma aynı işlemdedir.
      const claim = queuedClaim()
      if (claim) {
        const last = await this.lastSavedAt(agent.agentId, item.kind, item.id)
        if (last !== null && Date.parse(last) > Date.parse(claim.at)) throw queueRefusal('queue_line_stale')
      }
      const now = this.d.clock.nowIso()
      await this.d.db.run(
          `INSERT INTO runner_session (agent_id, item_kind, item_id, item_key, summary, summary_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(agent_id, item_kind, item_id) DO UPDATE SET summary = excluded.summary, summary_at = excluded.summary_at, updated_at = excluded.updated_at`
        , [agent.agentId, item.kind, item.id, item.key, text, now, now])
      await tx.audit({ action: 'saveWorkSummary', recordType: item.kind, recordId: item.id, summary: `${item.key} çalışma özeti kaydedildi`, payload: { chars: text.length } })
      return { itemKey: item.key, itemKind: item.kind, chars: text.length }
    })
  }

  /** Duran özetin zamanı: son `ok` denetim satırının beyanı, yoksa `at`; satır yoksa `summary_at`. Özet yoksa `null`. */
  private async lastSavedAt(agentId: string, kind: ItemKind, id: string): Promise<string | null> {
    const cur = await this.d.db.get('SELECT summary_at FROM runner_session WHERE agent_id = ? AND item_kind = ? AND item_id = ? AND summary IS NOT NULL', [agentId, kind, id]) as { summary_at: string | null } | undefined
    if (cur === undefined) return null
    const row = await this.d.db.get(
      `SELECT COALESCE(${jsonField('payload_json', '$.queuedAtClaimed')}, at) AS saved_at FROM audit_event WHERE record_type = ? AND record_id = ? AND actor_id = ? AND action = 'saveWorkSummary' AND result = 'ok' ORDER BY seq DESC LIMIT 1`,
      [kind, id, agentId],
    ) as { saved_at: string } | undefined
    return row?.saved_at ?? cur.summary_at
  }

  /** `get_work_summary`: yalnız çağıran ajan kimliğinin özeti. Okuma kapsamı: arşivli proje de kapsam dışı gibi 404. */
  async getSummary(p: Principal, ref: string): Promise<{ itemKey: string; itemKind: ItemKind; summary: string | null; summaryAt: string | null }> {
    const agent = agentOnly(p)
    const item = await this.resolveItem(ref, async (id) => {
      const row = await this.d.db.get('SELECT id, code, visibility, archived_at FROM project WHERE id = ?', [id]) as { id: string; code: string; visibility: string; archived_at: string | null } | undefined
      return row !== undefined && Scope.of(agent).canSeeProject(row)
    })
    const r = await this.d.db.get('SELECT summary, summary_at FROM runner_session WHERE agent_id = ? AND item_kind = ? AND item_id = ?', [agent.agentId, item.kind, item.id]) as { summary: string | null; summary_at: string | null } | undefined
    // Başkasının istediği onay `get_approval`'da 404; özeti yoksa burada da varlığı söylenmez.
    if (item.kind === 'approval' && r?.summary == null && !await this.d.db.get('SELECT 1 FROM approval WHERE id = ? AND requested_by = ?', [item.id, agent.agentId])) throw notFound()
    return { itemKey: item.key, itemKind: item.kind, summary: r?.summary ?? null, summaryAt: r?.summary_at ?? null }
  }

  private async resolveItem(ref: string, visible: (projectId: string) => Promise<boolean>): Promise<{ kind: ItemKind; id: string; key: string; projectId: string }> {
    const tables: Array<[ItemKind, string]> = [['issue', 'issue'], ['question', 'question'], ['spec', 'spec'], ['diagram', 'diagram'], ['approval', 'approval']]
    for (const [kind, table] of tables) {
      const rows = await this.d.db.all(`SELECT id, key, project_id FROM ${table} WHERE key = ? OR id = ?`, [ref, ref]) as Array<{ id: string; key: string; project_id: string }>
      // Görünürlük çağırandan: yazma yolu arşivli projeyi de bulur (kapsamdaki ajan 409 project_archived alır), okuma yolu bulmaz; kapsam dışı 404.
      for (const row of rows) if (await visible(row.project_id)) return { kind, id: row.id, key: row.key, projectId: row.project_id }
    }
    throw notFound()
  }
}

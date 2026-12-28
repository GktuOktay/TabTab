import type { z } from 'zod'
import type { CreateDiagramMarkInput } from '@tabtab/api-contract'
import { findHidden, type Principal } from '@tabtab/domain'
import type { CoreDeps } from '../core/deps.js'
import { asAsync, asyncOf, type AsyncDb } from '../db/async.js'
import { notFound, validation } from '../core/errors.js'
import { Scope } from '../core/scope.js'
import type { Written, WriteCtx } from '../core/tx.js'
import { AppError } from '../http/problem.js'
import type { IssueService } from '../work/issues.js'
import { actorLabel, auditDiff } from '../work/common.js'
import type { DiagramRow, DocsRepo } from './repo.js'

// WP-6: diyagram tuvali konuşma dizileri (iğne mesajları) ve CEO işaretleri (düğümler + istek -> ajan için iş).
// Müşteri görünümü bunların hiçbirini görmez (iç iş akışı). Metinler düz metindir; gizli/biçim karakterleri reddedilir.

interface MessageRow {
  id: string
  pin_id: string
  by: string
  role: 'ceo' | 'agent'
  text: string
  at: string
}
interface MarkRow {
  id: string
  diagram_id: string
  node_ids: string
  text: string
  by: string
  at: string
  base_version: number
  issue_id: string
}

const noHidden = (path: string, text: string): void => {
  const hit = findHidden(text).find((h) => h.kind !== 'html')
  if (hit) throw new AppError(422, 'hidden_characters', 'Hidden characters', 'Hidden or bidirectional control characters are not allowed.', { errors: [{ path, message: hit.kind }] })
}

export class DiagramExtraService {
  constructor(
    private readonly d: CoreDeps,
    private readonly docs: DocsRepo,
    private readonly issues: IssueService,
  ) {}

  private get db(): AsyncDb {
    return asyncOf(this.d.db)
  }

  private async diagram(p: Principal, ref: string): Promise<DiagramRow> {
    const row = await asAsync(this.docs).diagramByRef(Scope.of(p).withArchived(), ref)
    if (!row) throw notFound()
    return row
  }

  /* ===================== iğne konuşmaları ===================== */

  async threads(p: Principal, ref: string) {
    const g = await this.diagram(p, ref)
    if (Scope.of(p).customer) return []
    const db = this.db
    return Promise.all((await asAsync(this.docs).pinsOf(g.id)).map(async (pin) => {
      const q = await asAsync(this.d.questions).rawQuestion(pin.question_id)
      const msgs = await db.all('SELECT * FROM diagram_pin_message WHERE pin_id = ? ORDER BY at, id', [pin.id]) as MessageRow[]
      return {
        id: pin.id,
        diagramId: pin.diagram_id,
        nodeId: pin.node_id,
        edgeId: pin.edge_id,
        by: pin.by,
        at: pin.at,
        question: { id: pin.question_id, key: q?.key ?? '', title: q?.title ?? '', status: q?.status ?? '' },
        messages: msgs.map((m) => ({ id: m.id, pinId: m.pin_id, by: m.by, role: m.role, text: m.text, at: m.at })),
      }
    }))
  }

  /** İğneye mesaj: CEO ve ajan yazar (ajan `answer_pin`, CEO tuval). */
  async addMessage(ctx: WriteCtx, ref: string, pinId: string, text: string): Promise<Written<{ id: string; pinId: string; by: string; role: 'ceo' | 'agent'; text: string; at: string }>> {
    const scope = Scope.of(ctx.principal)
    noHidden('text', text)
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const g = await asAsync(this.docs).diagramByRef(scope.forWriteGuard(), ref)
      if (!g || scope.customer) throw notFound()
      await asAsync(this.d.repo).guardProjectWrite(g.project_id)
      const pin = (await asAsync(this.docs).pinsOf(g.id)).find((x) => x.id === pinId)
      if (!pin) throw notFound()
      const by = actorLabel(ctx.principal)
      const role = ctx.principal.kind === 'ceo' ? 'ceo' : 'agent'
      const row: MessageRow = { id: this.d.ids.next('pm'), pin_id: pin.id, by, role, text, at: this.d.clock.nowIso() }
      await this.db.run('INSERT INTO diagram_pin_message (id, pin_id, "by", role, text, at) VALUES (@id, @pin_id, @by, @role, @text, @at)', { ...row })
      await tx.audit({ action: 'answerDiagramPin', recordType: 'diagram', recordId: g.id, ...auditDiff(null, { pinId: pin.id, role, bytes: text.length }), summary: `${g.key} iğnesine ${role === 'ceo' ? 'CEO' : 'ajan'} yanıtı` })
      if (role === 'agent') await this.d.notifications.notifyAsync({ event: 'info', title: `İğne yanıtı: ${g.key}`, meta: by, projectId: g.project_id, record: { type: 'diagram', id: g.id, visibility: g.visibility }, toPath: '/mimari', internalTitle: true })
      return { id: row.id, pinId: row.pin_id, by, role: role as 'ceo' | 'agent', text, at: row.at }
    })
  }

  /* ===================== CEO işaretleri ===================== */

  private async markView(r: MarkRow) {
    const issue = await asAsync(this.d.repo).rawIssue(r.issue_id)
    return { id: r.id, diagramId: r.diagram_id, nodeIds: JSON.parse(r.node_ids) as string[], text: r.text, by: r.by, at: r.at, baseVersion: r.base_version, issueId: r.issue_id, issueKey: issue?.key ?? '', issueStatus: issue?.status ?? '' }
  }

  async marks(p: Principal, ref: string) {
    const g = await this.diagram(p, ref)
    if (Scope.of(p).customer) return []
    const rows = await this.db.all('SELECT * FROM diagram_mark WHERE diagram_id = ? ORDER BY at, id', [g.id]) as MarkRow[]
    return Promise.all(rows.map((r) => this.markView(r)))
  }

  /**
   * CEO düğümleri seçip istek yazar: ajan için bağlı bir iş (issue) açılır ve işaret kaydedilir. İş ve işaret iki ayrı işlemdir
   * (iş servisi kendi işlemini yürütür); işaret yazımı başarısız olursa iş kalır ve CEO işareti yeniden dener.
   */
  async addMark(ctx: WriteCtx, ref: string, input: z.infer<typeof CreateDiagramMarkInput>): Promise<Written<Awaited<ReturnType<DiagramExtraService['markView']>>>> {
    noHidden('text', input.text)
    const scope = Scope.of(ctx.principal)
    const g = await asAsync(this.docs).diagramByRef(scope.forWriteGuard(), ref)
    if (!g || scope.customer) throw notFound()
    await asAsync(this.d.repo).guardProjectWrite(g.project_id) // iş açılmadan önce (K-2)
    const body = JSON.parse((await asAsync(this.docs).versionOf('diagram', g.id, g.current_version))!.body) as { nodes: Array<{ id: string; label: string }> }
    const byId = new Map(body.nodes.map((n) => [n.id, n.label]))
    if (input.nodeIds.some((id) => !byId.has(id))) throw validation({ path: 'nodeIds', code: 'not_found' })
    const lines = input.nodeIds.map((id) => `- ${byId.get(id)} (${id})`).join('\n')
    const issue = await asAsync(this.issues).create(ctx, {
      projectId: g.project_id,
      title: `${g.key}: ${input.text.replace(/\s+/g, ' ').slice(0, 120)}`,
      body: `${input.text}\n\nDiyagram ${g.key} v${g.current_version}, işaretli düğümler:\n${lines}`,
    })
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const row: MarkRow = { id: this.d.ids.next('mk'), diagram_id: g.id, node_ids: JSON.stringify(input.nodeIds), text: input.text, by: actorLabel(ctx.principal), at: this.d.clock.nowIso(), base_version: g.current_version, issue_id: issue.value.row.id }
      await this.db.run('INSERT INTO diagram_mark (id, diagram_id, node_ids, text, "by", at, base_version, issue_id) VALUES (@id, @diagram_id, @node_ids, @text, @by, @at, @base_version, @issue_id)', { ...row })
      await tx.audit({ action: 'createDiagramMark', recordType: 'diagram', recordId: g.id, ...auditDiff(null, { markId: row.id, nodes: input.nodeIds.length, issue: issue.value.row.key }), summary: `${g.key} üzerinde ${input.nodeIds.length} düğüm işaretlendi (${issue.value.row.key})` })
      return this.markView(row)
    })
  }
}

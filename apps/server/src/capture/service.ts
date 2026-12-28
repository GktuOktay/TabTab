import type { z } from 'zod'
import { AGENT_ID_PATTERN, type CreateCaptureInput, type InitProjectInput, type RequestProjectInput } from '@tabtab/api-contract'
import { checkCreateProject, type Principal } from '@tabtab/domain'
import { effectivePolicyMode } from '../approvals/policy.js'
import type { ApprovalService } from '../approvals/service.js'
import type { CoreDeps } from '../core/deps.js'
import { jsonField } from '../db/dialect.js'
import { notFound, unwrap } from '../core/errors.js'
import { Scope, assertProjectRowWritable } from '../core/scope.js'
import type { Written, WriteCtx } from '../core/tx.js'
import { AppError } from '../http/problem.js'
import type { GitService } from '../git/service.js'
import type { DocsService } from '../docs/service.js'
import type { MiscService } from '../misc/service.js'
import type { IssueService } from '../work/issues.js'
import type { ProjectService } from '../work/projects.js'
import { actorLabel, mustProject } from '../work/common.js'

// WP-10 (F-29, F-31, F-109, F-110): hızlı yakalama, tek çağrıda proje açılışı, ajanın proje isteği (onay).
// spec-0011 (ADR-0010): `createDirect`, `write:projects` kapsamlı ajanın projeyi onaysız açması (kota, kill switch, tek işlem).
// Çekirdek servisler kendi işlemini açar (iç içe işlem yok): yakalama sırayla "kayıt" + "yakalama izi" yazar. Her adım denetlidir.

type Ctx = z.infer<typeof CreateCaptureInput>['context']
type CaptureOut = {
  id: string
  kind: 'issue' | 'expectation' | 'note'
  projectId: string
  record: { type: 'issue' | 'expectation' | 'comment' | 'document'; id: string; key: string }
  linkedKey: string | null
  createdAt: string
}
type InitOut = { created: boolean; projectId: string; code: string; states: number; labels: number; phaseId: string | null; docs: Array<{ id: string; key: string; title: string; audience: 'customer' | 'technical'; created: boolean }> }

const PLAN_DOCS = [
  { audience: 'customer', title: 'Müşteri planı', body: '# Müşteri planı\n\n## Amaç\n\n_Müşterinin gördüğü hedef, tek paragraf._\n\n## Kapsam\n\n- \n\n## Teslim takvimi\n\n| Aşama | Tarih |\n|---|---|\n|  |  |\n\n## Müşteriden beklenenler\n\n- \n' },
  { audience: 'technical', title: 'Teknik plan', body: '# Teknik plan\n\n## Mimari özet\n\n_Bileşenler ve aralarındaki bağlar._\n\n## Kararlar\n\n- \n\n## Riskler\n\n- \n\n## İş kırılımı\n\n- \n' },
] as const

/** spec-0011: ajanın 24 saatte açabileceği proje sayısı (kayan pencere, arşivliler dahil). */
export const PROJECT_QUOTA = 3
const QUOTA_WINDOW_MS = 86_400_000
type DirectOut = { projectId: string; code: string; state: 'created'; docs: Array<{ id: string; key: string; title: string; audience: 'customer' | 'technical' }> }

/** `project.created_by` ajan etiketi mi (CEO, `system:` ve `import:` gibi etiketler değil). */
const isAgentLabel = (by: string | undefined): boolean => by !== undefined && by !== 'ceo' && AGENT_ID_PATTERN.test(by)

const codeTaken = (): AppError => new AppError(409, 'rule_violation', 'Rule violation', 'The project code is already in use.', { errors: [{ path: 'code', message: 'taken' }] })

const oneLine = (s: string, max: number): string => s.replace(/\s+/g, ' ').trim().slice(0, max)

/** Gösterilen rota yalnız yoldur: sorgu ve parça (belirteç taşıyabilir) atılır. */
const cleanRoute = (r: string): string => r.split(/[?#]/)[0]!.slice(0, 300)

/** D-3: depo aşamasında hata; alt kod yalnız CEO bildirimine gider. */
class RepoPhaseError extends Error {
  constructor(readonly subcode: string) {
    super(`git:${subcode}`)
  }
}

export class CaptureService {
  constructor(
    private readonly d: CoreDeps,
    private readonly x: { projects: ProjectService; issues: IssueService; misc: MiscService; docs: DocsService; approvals: ApprovalService; git: GitService },
  ) {
    x.approvals.onEnvelopeDecided((id, decision) => this.onDecided(id, decision))
  }

  /* ===================== hızlı yakalama (F-109) ===================== */

  private describe(text: string, ctx: Ctx): string {
    const lines = [text.trim()]
    if (ctx) {
      lines.push('', '— Yakalama bağlamı —', `Sayfa: ${cleanRoute(ctx.route)}`)
      if (ctx.recordType && ctx.recordRef) lines.push(`Kayıt: ${ctx.recordType} ${oneLine(ctx.recordRef, 64)}`)
      const sel = (ctx.selectedText ?? '').trim()
      if (sel) lines.push('Seçili metin:', ...sel.slice(0, 4000).split('\n').map((l) => `> ${l}`))
    }
    return lines.join('\n').slice(0, 19_000)
  }

  create(ctx: WriteCtx, input: z.infer<typeof CreateCaptureInput>): Written<CaptureOut> {
    const scope = Scope.of(ctx.principal)
    const proj = mustProject(this.d.repo, scope, input.projectId)
    const c = input.context
    // Bağlam bir işe işaret ediyorsa ve aynı projedeyse bağlanır; eski/yabancı bağ sessizce düşer (yakalama yine de kaydedilir).
    const linked = c?.recordType === 'issue' && c.recordRef ? this.d.repo.issueByRef(scope, c.recordRef) : null
    const issue = linked && linked.project_id === proj.id ? linked : null
    const description = this.describe(input.text, c)
    const title = oneLine(input.text.split('\n')[0]!, 120) || 'Hızlı istek'

    let record: CaptureOut['record']
    if (input.kind === 'issue') {
      const w = this.x.issues.create(ctx, { projectId: proj.id, title, body: description, status: 'todo' })
      record = { type: 'issue', id: w.value.row.id, key: w.value.row.key }
    } else if (input.kind === 'expectation') {
      const w = this.x.misc.createExpectation(ctx, { projectId: proj.id, title, description, ...(issue ? { issueId: issue.id } : {}) })
      record = { type: 'expectation', id: w.value.row.id, key: w.value.row.key }
    } else if (issue) {
      const w = this.x.issues.addComment(ctx, issue.id, { text: description.slice(0, 5000), visibility: 'internal' })
      record = { type: 'comment', id: w.value.id, key: issue.key }
    } else {
      const w = this.x.docs.createDocument(ctx, { projectId: proj.id, title: `Not: ${title}`.slice(0, 200), body: description, kind: 'belge', book: 'Notlar', format: 'markdown', status: 'draft' })
      record = { type: 'document', id: w.value.row.id, key: w.value.row.key }
    }

    const now = this.d.clock.nowIso()
    const id = this.d.ids.next('cp')
    const stored = JSON.stringify({ route: c ? cleanRoute(c.route) : null, recordType: c?.recordType ?? null, recordRef: c?.recordRef ?? null, linkedKey: issue?.key ?? null, selectedText: c?.selectedText ? c.selectedText.slice(0, 4000) : null })
    const w = this.d.uow.write(ctx, (tx) => {
      this.d.db.prepare('INSERT INTO capture (id, project_id, kind, record_type, record_id, record_key, context_json, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, proj.id, input.kind, record.type, record.id, record.key, stored, actorLabel(ctx.principal), now)
      tx.audit({ action: 'createCapture', recordType: 'capture', recordId: id, after: JSON.stringify({ kind: input.kind, record: record.key, route: c ? cleanRoute(c.route) : null, linked: issue?.key ?? null, selectedChars: c?.selectedText?.length ?? 0 }), summary: `Hızlı yakalama: ${input.kind} → ${record.key}` })
      return { id, kind: input.kind, projectId: proj.id, record, linkedKey: issue?.key ?? null, createdAt: now } satisfies CaptureOut
    })
    return { value: w.value, auditId: w.auditId }
  }

  /* ===================== proje açılışı (F-31, F-110) ===================== */

  /** İdempotent: aynı kod varsa eksikleri (durum/etiket/ilk faz zaten projeyle gelir) ve plan belgelerini tamamlar. */
  init(ctx: WriteCtx, input: z.infer<typeof InitProjectInput>): { value: InitOut; auditId: string | null } {
    const scope = Scope.of(ctx.principal)
    let created = false
    let auditId: string | null = null
    // Arşivli projede idempotent tamamlama da yazmadır: 409 `project_archived` (kapsam dışı ajan: `null`, kod alınmış gibi davranır).
    let proj = this.d.repo.projectByRef(scope.forWriteGuard(), input.code)
    if (proj) assertProjectRowWritable(proj)
    // spec-0011: ajanın açtığı projeye CEO `init` (idempotent tamamlama) uygulanmaz; kod alınmıştır. CEO ve sistem projelerinde davranış aynı.
    if (proj && isAgentLabel(proj.created_by)) throw codeTaken()
    if (!proj) {
      const w = this.x.projects.create(ctx, { code: input.code, title: input.title, ...(input.description !== undefined ? { description: input.description } : {}), startDate: input.startDate, targetDate: input.targetDate, ...(input.customerName !== undefined ? { customerName: input.customerName } : {}), ...(input.visibility !== undefined ? { visibility: input.visibility } : {}) })
      created = true
      auditId = w.auditId
      proj = this.d.repo.projectByRef(scope, w.value.id)
      if (!proj) throw notFound()
    }
    const docs: InitOut['docs'] = []
    if (input.withPlanDocs) {
      const existing = this.x.docs.listDocuments(ctx.principal, { project: [proj.id], kind: ['plan'], limit: 200 }).items
      for (const t of PLAN_DOCS) {
        const have = existing.find((e) => e.title === t.title)
        if (have) {
          docs.push({ id: have.id, key: have.key, title: have.title, audience: t.audience, created: false })
          continue
        }
        const w = this.x.docs.createDocument(ctx, { projectId: proj.id, title: t.title, body: t.body, kind: 'plan', book: 'Planlar', format: 'markdown', status: 'draft' })
        auditId = w.auditId ?? auditId
        docs.push({ id: w.value.row.id, key: w.value.row.key, title: t.title, audience: t.audience, created: true })
      }
    }
    const view = scope
    return {
      value: { created, projectId: proj.id, code: proj.code, states: this.d.repo.listStates(view, proj.id).length, labels: this.d.repo.listLabels(view, proj.id).length, phaseId: proj.active_phase_id, docs },
      auditId,
    }
  }

  /* ===================== ajanın doğrudan proje açışı (spec-0011) ===================== */

  /**
   * `write:projects` kapsamlı, tüm projeleri kapsayan ajan token'ı projeyi onaysız açar. Tek işlem (`BEGIN IMMEDIATE`; iç yazmalar katılır):
   * kill switch, kota (< 3 / kayan 24 sa) ve kod doluluğu işlem İÇİNDE okunur (yarış), sonra proje + iskelet + iki plan belgesi + çapalı denetim.
   * `init()` kullanılmaz: dolu kod asla "tamamlama" olmaz (ajan CEO projesine yazamaz). Bildirim COMMIT sonrası, hatası işlemi etkilemez.
   */
  createDirect(ctx: WriteCtx, input: { code: string; title: string; description?: string | undefined; customerName?: string | undefined; startDate: string; targetDate: string }): Written<DirectOut> {
    const p = ctx.principal
    if (p.kind !== 'agent' || p.projects !== '*') throw new AppError(403, 'forbidden', 'Forbidden', 'Direct project creation needs an agent token that covers all projects.')
    const by = actorLabel(p)
    let w: Written<DirectOut>
    try {
      w = this.d.uow.write(ctx, (tx) => {
        if (effectivePolicyMode(this.d.db, null, 'agent_project_create').mode !== 'auto') throw new AppError(409, 'direct_create_disabled', 'Direct project creation is disabled', 'The CEO turned off direct project creation by agents.')
        const cutoff = new Date(Date.parse(this.d.clock.nowIso()) - QUOTA_WINDOW_MS).toISOString()
        const used = (this.d.db.prepare('SELECT COUNT(*) AS n FROM project WHERE created_by = ? AND created_at > ?').get(by, cutoff) as { n: number }).n
        if (used >= PROJECT_QUOTA) throw new AppError(429, 'project_quota', 'Project quota reached', `An agent may open ${PROJECT_QUOTA} projects per 24 hours.`)
        const created = this.x.projects.create(ctx, { code: input.code, title: input.title, ...(input.description !== undefined ? { description: input.description } : {}), startDate: input.startDate, targetDate: input.targetDate, ...(input.customerName !== undefined ? { customerName: input.customerName } : {}) })
        const projectId = created.value.id
        const docs: DirectOut['docs'] = []
        for (const t of PLAN_DOCS) {
          const d = this.x.docs.createDocument(ctx, { projectId, title: t.title, body: t.body, kind: 'plan', book: 'Planlar', format: 'markdown', status: 'draft' })
          docs.push({ id: d.value.row.id, key: d.value.row.key, title: t.title, audience: t.audience })
        }
        tx.audit({ action: 'agentCreateProject', recordType: 'project', recordId: projectId, summary: `Ajan proje açtı: ${input.code} (${by})`, payload: { agentId: p.agentId, tokenId: p.tokenId, code: input.code, projectId } }, { anchor: true })
        return { projectId, code: input.code, state: 'created' as const, docs }
      })
    } catch (e) {
      if (e instanceof AppError && e.code === 'project_quota') this.noteQuotaExceeded(by)
      throw e
    }
    try {
      this.d.notifications.notify({ event: 'info', title: `Ajan proje açtı: ${w.value.code} (${p.agentId})`, projectId: w.value.projectId, toPath: '/projeler', record: null })
    } catch (e) {
      this.d.logger.warn({ err: e }, 'agent project created notification failed')
    }
    return w
  }

  /** Kota aşımı: son 24 saatte bu ajanın önceki `project_quota` reddi yoksa CEO'ya bir kez haber (işlem dışında; bu çağrının `denied` satırı sonra yazılır). */
  private noteQuotaExceeded(agentId: string): void {
    try {
      const since = new Date(Date.parse(this.d.clock.nowIso()) - QUOTA_WINDOW_MS).toISOString()
      const prior = this.d.db.prepare(`SELECT 1 FROM audit_event WHERE actor_id = ? AND action = 'agentCreateProject' AND result = 'denied' AND ${jsonField('payload_json', '$.code')} = 'project_quota' AND at > ? LIMIT 1`).get(agentId, since)
      if (prior === undefined) this.d.notifications.notify({ event: 'info', title: `Ajan proje kotasını aştı: ${agentId}`, projectId: null, toPath: '/projeler', record: null })
    } catch (e) {
      this.d.logger.warn({ err: e }, 'project quota notification failed')
    }
  }

  /* ===================== ajanın proje isteği (onay) ===================== */

  /**
   * `create_project` yalnız istek açar (onaysız açış `write:projects` ile `createDirect`): istek, bağlı olduğu mevcut projede zarf onayı açar; CEO passkey ile onaylayınca sunucu projeyi açar (init).
   * Kod ve tarihler istek anında doğrulanır; onay anında kod hâlâ boş olmalıdır.
   */
  request(ctx: WriteCtx, anchorProject: string, input: z.infer<typeof RequestProjectInput>): Written<{ requestId: string; approvalId: string; approvalKey: string }> {
    const anchor = mustProject(this.d.repo, Scope.of(ctx.principal), anchorProject)
    unwrap(checkCreateProject({ code: input.code, title: input.title, startDate: input.startDate, targetDate: input.targetDate }, this.d.repo.takenProjectCodes()))
    // D-3 (S-07): ajana yalnız genel `invalid_repo_path` döner (dosya sistemi yoklaması yok); alt kod CEO bildirimindedir.
    let repoLine = ''
    if (input.repoPath !== undefined) {
      const branch = input.defaultBranch ?? 'main'
      const r = this.x.git.inspectRepo(input.repoPath, { branch })
      if (!r.ok) {
        this.d.notifications.notify({ event: 'info', title: `Proje isteği reddedildi (${input.code}): geçersiz depo yolu, ${r.subcode}`, projectId: anchor.id, toPath: '/projeler', record: null })
        throw new AppError(422, 'invalid_repo_path', 'Invalid repository path', 'The repository path cannot be used.')
      }
      repoLine = ` repo: ${r.path} @ ${branch}`
    }
    const requestId = this.d.ids.next('pq')
    const by = actorLabel(ctx.principal)
    const w = this.x.approvals.create(
      ctx,
      { projectId: anchor.id, type: 'push', action: `Yeni proje aç: ${input.code} — ${oneLine(input.title, 80)}`, impact: `${input.code} kodlu yeni proje açılır (yedi durum, etiketler, ilk faz, müşteri ve teknik plan taslağı). Silinemez, arşivlenebilir.${repoLine}`, reversible: false, evidence: [`project_request:${requestId}`, `code:${input.code}`, `by:${by}`] },
      (_tx, ap) => {
        const now = this.d.clock.nowIso()
        this.d.db.prepare('INSERT INTO project_request (id, approval_id, params_json, status, project_id, result, requested_by, created_at, updated_at) VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, ?)').run(requestId, ap.id, JSON.stringify(input), 'requested', by, now, now)
      },
    )
    return { auditId: w.auditId, value: { requestId, approvalId: w.value.body.id, approvalKey: w.value.body.key } }
  }

  private async onDecided(approvalId: string, decision: 'approved' | 'rejected'): Promise<void> {
    const pr = this.d.db.prepare('SELECT * FROM project_request WHERE approval_id = ?').get(approvalId) as { id: string; params_json: string; status: string } | undefined
    if (!pr) return
    const now = (): string => this.d.clock.nowIso()
    const set = (to: string, projectId: string | null, result: string | null): boolean => this.d.db.prepare("UPDATE project_request SET status = ?, project_id = COALESCE(?, project_id), result = ?, updated_at = ? WHERE id = ? AND status = 'requested'").run(to, projectId, result, now(), pr.id).changes === 1
    if (decision === 'rejected') {
      set('rejected', null, null)
      return
    }
    // Kapılar git eylemiyle aynı: onay satırı `approved`, karar CEO'dan (oturum); `webauthn` kipinde assertion da kayıtlı olmalı.
    const ap = this.d.specs.rawApproval(approvalId)
    if (!ap || ap.status !== 'approved' || (ap.auth_mode === 'webauthn' && ap.assertion_json === null) || ap.decided_by !== 'ceo') {
      set('failed', null, 'not_approved')
      return
    }
    const sys: WriteCtx = { principal: { kind: 'system', job: 'project-request' } satisfies Principal, requestId: null }
    const input = JSON.parse(pr.params_json) as z.infer<typeof RequestProjectInput>
    // spec-0011: istek ile doğrudan açış çakışabilir; kod bu arada alındıysa istek başarısız olur, projeye hiçbir şey yazılmaz.
    if (this.d.repo.takenProjectCodes().includes(input.code)) {
      set('failed', null, 'code_taken')
      this.d.notifications.notify({ event: 'info', title: `Proje isteği başarısız (${input.code}): code_taken`, projectId: null, toPath: '/projeler', record: null })
      return
    }
    // D-3: proje + git bağlantısı + durum + denetim TEK işlemde; hata hepsini geri alır (AC-24). Bildirim COMMIT sonrası.
    try {
      const r = this.d.uow.write(sys, (tx) => {
        let repoPath: string | undefined
        const branch = input.defaultBranch ?? 'main'
        if (input.repoPath !== undefined) {
          const chk = this.x.git.inspectRepo(input.repoPath, { branch })
          if (!chk.ok) throw new RepoPhaseError(chk.subcode)
          repoPath = chk.path
        }
        const out = this.init(sys, { ...input, withPlanDocs: true })
        if (repoPath !== undefined) {
          try {
            this.x.git.connect(sys, out.value.projectId, { repoPath, defaultBranch: branch, mode: 'poll', isProduct: false })
          } catch (e) {
            throw new RepoPhaseError(e instanceof AppError && typeof e.extra?.['subcode'] === 'string' ? (e.extra['subcode'] as string) : 'connect_failed')
          }
        }
        if (!set('created', out.value.projectId, null)) throw new Error('request_not_pending')
        tx.audit({ action: 'createProject', recordType: 'project_request', recordId: pr.id, summary: `Proje isteği onaylandı ve açıldı: ${out.value.code}`, payload: { projectId: out.value.projectId } })
        return out.value
      })
      this.d.notifications.notify({ event: 'info', title: `Proje açıldı: ${r.value.code}`, projectId: r.value.projectId, toPath: '/projeler', record: null })
    } catch (e) {
      if (e instanceof RepoPhaseError) {
        set('failed', null, 'git:invalid_repo_path')
        this.d.notifications.notify({ event: 'info', title: `Proje isteği başarısız (${input.code}): depo bağlanamadı, ${e.subcode}`, projectId: null, toPath: '/projeler', record: null })
        return
      }
      set('failed', null, (e instanceof Error ? e.message : 'error').slice(0, 300))
    }
  }

  /** Test/yönetim için: isteğin durumu. */
  requestStatus(approvalId: string): { status: string; projectId: string | null } | null {
    return (this.d.db.prepare('SELECT status, project_id AS "projectId" FROM project_request WHERE approval_id = ?').get(approvalId) as { status: string; projectId: string | null } | undefined) ?? null
  }
}


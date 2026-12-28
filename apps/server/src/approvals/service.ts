import { namedScope } from '../work/named-scope.js'
import type { z } from 'zod'
import type { CreateApprovalInput, DecideApprovalInput } from '@tabtab/api-contract'
import { approveChallenge, checkRequestApproval, keyFor, policyKindFor, routeApproval, sha256Hex, type Approval as DApproval, type PolicyKind, type Principal } from '@tabtab/domain'
import { proveStep } from '../core/assertion.js'
import type { CoreDeps } from '../core/deps.js'
import { notFound, ruleViolation, unwrap, validation } from '../core/errors.js'
import { assertMatch, type IfMatch } from '../core/etag.js'
import { orderLen, type ListExtras } from '../core/listfilter.js'
import { assertCursorShape, type Page } from '../core/paging.js'
import { Scope } from '../core/scope.js'
import { nextCounterAsync } from '../core/rowops.js'
import type { AsyncTx, AuditEntry, Tx, Written, WriteCtx } from '../core/tx.js'
import { asAsync, asyncOf } from '../db/async.js'
import { AppError } from '../http/problem.js'
import { actorLabel, auditDiff, mustProject, mustProjectAsync } from '../work/common.js'
import { ASORT, type ApprovalRow, type SpecRow } from '../specs/repo.js'
import { loadAgg, toDomain } from '../specs/model.js'
import type { SpecService } from '../specs/service.js'
import { mapApproval } from './mappers.js'
import { effectivePolicyModeAsync, type PolicyService } from './policy.js'

// Onay ve zarf onayı (T-20; K-11, K-34): imza onayı spec durum makinesinden doğar; zarf onayı (`push`, `deploy`, `silme`)
// ajan ya da CEO açar. Karar `POST /approvals/{id}/decide`: imza onayı = `SpecService.sign` (tek imza yolu), imza reddi = değişiklik
// isteği (WebAuthn yok), zarf onayı ve reddi = CEO oturumu (ADR-0008) ya da isteğe bağlı passkey assertion + `tabtab-approve-v1` challenge'ı + olay çapası.

type ApprovalView = ReturnType<typeof mapApproval>
const sys = Scope.of({ kind: 'system', job: 'approval' })

type CreateInput = z.infer<typeof CreateApprovalInput>

/* `create` ve `createAsync`'in ortak, veritabanına dokunmayan parçaları. */

function assertMayRequest(open: number, by: string, type: CreateInput['type']): void {
  unwrap(checkRequestApproval(Array.from({ length: open }, () => ({ status: 'pending', type: 'push', requestedBy: by }) as unknown as DApproval), by, type))
}

function linkedSpec(spec: SpecRow | null, projectId: string): { specId: string; versionN: number } {
  if (!spec || spec.project_id !== projectId) throw validation({ path: 'specId', code: 'not_found' })
  return { specId: spec.id, versionN: spec.current_version }
}

function newApproval(a: { id: string; code: string; projectId: string; n: number; by: string; input: CreateInput; link: { specId: string; versionN: number } | null; mode: NonNullable<ApprovalRow['auth_mode']>; now: string }): ApprovalRow {
  const { input, now, by } = a
  const auto = a.mode === 'auto'
  return {
    id: a.id,
    key: keyFor.approval(a.code, a.n),
    project_id: a.projectId,
    phase_id: null,
    title: `${input.type}: ${input.action.slice(0, 80)}`,
    status: auto ? 'approved' : 'pending',
    visibility: 'internal',
    created_at: now,
    updated_at: now,
    version: 1,
    archived_at: null,
    created_by: by,
    type: input.type,
    action: input.action,
    impact: input.impact,
    reversible: input.reversible ? 1 : 0,
    evidence: JSON.stringify(input.evidence),
    requested_by: by,
    spec_id: a.link?.specId ?? null,
    version_n: a.link?.versionN ?? null,
    decided_by: auto ? 'policy' : null,
    decided_at: auto ? now : null,
    decision_note: auto ? 'Politika: onay gerekmez (otomatik)' : null,
    assertion_json: null,
    auth_mode: a.mode,
  }
}

const openedNotice = (row: ApprovalRow) => ({ event: 'approval_opened' as const, title: `Onay bekliyor: ${row.title}`, meta: `${row.requested_by} · ${row.key}`, projectId: row.project_id, record: { type: 'approval', id: row.id, visibility: 'internal' as const }, toPath: '/onaylar', internalTitle: true })

const openedAudit = (row: ApprovalRow, reversible: boolean): AuditEntry => ({ action: 'requestApproval', recordType: 'approval', recordId: row.id, ...auditDiff(null, { key: row.key, type: row.type, reversible, specId: row.spec_id, authMode: row.auth_mode }), summary: `Onay istendi: ${row.key} (${row.type}, ${row.auth_mode})` })

const domainApproval = (a: ApprovalRow): DApproval => ({ id: a.id, title: a.title, status: a.status, type: a.type, specId: a.spec_id }) as unknown as DApproval

/** Zarf kararı sonrası (işlem tamamlandıktan sonra) çağrılır; yürütme gibi yan etkiler burada, onay satırı kalıcı olduktan sonra çalışır. */
export type EnvelopeDecidedHook = (approvalId: string, decision: 'approved' | 'rejected') => Promise<void>

export class ApprovalService {
  private readonly decidedHooks: EnvelopeDecidedHook[] = []

  onEnvelopeDecided(h: EnvelopeDecidedHook): void {
    this.decidedHooks.push(h)
  }

  constructor(
    private readonly d: CoreDeps,
    private readonly specSvc: SpecService,
    private readonly policies: PolicyService,
  ) {
    d.notifications.registerCounter('approvals', (p, ids, named) => d.specs.pendingApprovalCount(ids ? (named ? Scope.of(p).withArchived() : Scope.of(p)).narrow(ids) : Scope.of(p)))
    d.sign.register('approval', (req) => this.signSubject(req))
  }

  private signSubject(req: { subjectId: string; versionN?: number | undefined; bind?: Record<string, unknown> | undefined }) {
    const ap = this.d.specs.approvalByRef(sys, req.subjectId)
    if (!ap) throw notFound()
    this.d.repo.guardProjectWrite(ap.project_id) // arşivli projede nonce üretilmeden 409 (K-2)
    if (ap.status !== 'pending') throw ruleViolation('approval_stale', `${ap.key} zaten karara bağlanmış.`)
    if (ap.type === 'imza') {
      const spec = ap.spec_id ? this.d.specs.rawSpec(ap.spec_id) : null
      if (!spec) throw notFound()
      return this.specSvc.signSubject(spec.id, req.versionN ?? spec.current_version)
    }
    const decision = req.bind?.decision
    if (decision !== 'approved' && decision !== 'rejected') throw validation({ path: 'bind.decision', code: 'required' })
    return {
      purpose: 'approve' as const,
      subjectId: ap.id,
      bind: { decision },
      challenge: (nonce: string) => this.challenge(ap, decision, nonce),
    }
  }

  private challenge(ap: ApprovalRow, decision: 'approved' | 'rejected', nonce: string): Uint8Array {
    return approveChallenge({ approvalId: ap.id, type: ap.type, decision, projectId: ap.project_id, specId: ap.spec_id, action: ap.action, impact: ap.impact, reversible: ap.reversible === 1, evidence: JSON.parse(ap.evidence) as unknown, nonce })
  }

  /* ===================== okuma ===================== */

  list(p: Principal, q: ListExtras & { project?: string[] | undefined; status?: string[] | undefined; type?: string[] | undefined; cursor?: string | undefined; limit?: number | undefined }): Page<ApprovalView> {
    assertCursorShape(q.cursor, orderLen(q.sort, ASORT))
    const { project, ...rest } = q
    const { scope, ids } = namedScope(this.d.repo, p, project)
    const page = this.d.specs.listApprovals(scope, { ...rest, projects: ids, requestedBy: p.kind === 'agent' ? p.agentId : undefined })
    return { ...page, items: page.items.map(mapApproval) }
  }

  get(p: Principal, ref: string): { row: ApprovalRow; body: ApprovalView } {
    const row = this.d.specs.approvalByRef(Scope.of(p).withArchived(), ref, p.kind === 'agent' ? p.agentId : undefined)
    if (!row) throw notFound()
    return { row, body: mapApproval(row) }
  }

  /* ===================== açma (K-34) ===================== */

  /** `extra`: aynı işlemde ek satır yazmak için (örn. git eylemi onayla birlikte atomik doğar). */
  create(ctx: WriteCtx, input: z.infer<typeof CreateApprovalInput>, extra?: (tx: Tx, row: ApprovalRow) => void, opts?: { policyKind?: PolicyKind }): Written<{ row: ApprovalRow; body: ApprovalView }> {
    const { specs, repo, clock, ids, notifications } = this.d
    return this.d.uow.write(ctx, (tx) => {
      const scope = Scope.of(ctx.principal)
      const project = mustProject(repo, scope, input.projectId)
      const by = actorLabel(ctx.principal)
      assertMayRequest(specs.pendingEnvelopeCount(by), by, input.type)
      const link = input.specId !== undefined ? linkedSpec(specs.specByRef(scope, input.specId), project.id) : null
      const now = clock.nowIso()
      // WP-14: açılırken geçerli politika kipi kayda yazılır (alt sınır domain'de uygulanır). `auto` = onay gerekmez, kayıt hemen `approved`.
      const { mode } = this.policies.effective(project.id, opts?.policyKind ?? policyKindFor(input.type))
      const n = repo.nextCounter(project.id, 'approval')
      const row = newApproval({ id: ids.next('ap'), code: project.code, projectId: project.id, n, by, input, link, mode, now })
      specs.insertApproval(row)
      extra?.(tx, row)
      if (row.status === 'pending') notifications.notify(openedNotice(row))
      tx.audit(openedAudit(row, input.reversible))
      return { row, body: mapApproval(row) }
    })
  }

  async createAsync(ctx: WriteCtx, input: CreateInput, extra?: (tx: AsyncTx, row: ApprovalRow) => Promise<void>, opts?: { policyKind?: PolicyKind }): Promise<Written<{ row: ApprovalRow; body: ApprovalView }>> {
    const { clock, ids, notifications, db } = this.d
    const specs = asAsync(this.d.specs)
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const project = await mustProjectAsync(asAsync(this.d.repo), scope, input.projectId)
      const by = actorLabel(ctx.principal)
      assertMayRequest(await specs.pendingEnvelopeCount(by), by, input.type)
      const link = input.specId !== undefined ? linkedSpec(await specs.specByRef(scope, input.specId), project.id) : null
      const now = clock.nowIso()
      const { mode } = await effectivePolicyModeAsync(asyncOf(db), project.id, opts?.policyKind ?? policyKindFor(input.type))
      const n = await nextCounterAsync(asyncOf(db), project.id, 'approval')
      const row = newApproval({ id: ids.next('ap'), code: project.code, projectId: project.id, n, by, input, link, mode, now })
      await specs.insertApproval(row)
      await extra?.(tx, row)
      if (row.status === 'pending') await notifications.notifyAsync(openedNotice(row))
      await tx.audit(openedAudit(row, input.reversible))
      return { row, body: mapApproval(row) }
    })
  }

  /** Politikası `auto` olan onay açılışında: yan etkileri (örn. git yürütmesi) satır kalıcı olduktan sonra tetikler. `session`/`webauthn` onaylarda no-op. */
  async settleAuto(approvalId: string): Promise<void> {
    const ap = this.d.specs.rawApproval(approvalId)
    if (!ap || ap.auth_mode !== 'auto' || ap.status !== 'approved' || ap.decided_by !== 'policy') return
    await this.runHooks(ap.id, 'approved', ap.key)
  }

  private async runHooks(id: string, decision: 'approved' | 'rejected', key: string): Promise<void> {
    for (const h of this.decidedHooks) {
      try {
        await h(id, decision)
      } catch (e) {
        this.d.logger.error({ err: e, approval: key }, 'envelope decided hook failed')
      }
    }
  }

  /* ===================== karar (K-11) ===================== */

  async decide(ctx: WriteCtx, ref: string, input: z.infer<typeof DecideApprovalInput>, match: IfMatch): Promise<Written<{ row: ApprovalRow; body: ApprovalView }>> {
    const { specs, clock } = this.d
    const scope = Scope.of(ctx.principal)
    const cur = specs.approvalByRef(scope.forWriteGuard(), ref)
    if (!cur) throw notFound()
    this.d.repo.guardProjectWrite(cur.project_id) // nonce/passkey doğrulamasından önce (K-2)
    assertMatch(match, cur)
    const spec = cur.spec_id ? specs.rawSpec(cur.spec_id) : null
    const dspec = spec ? toDomain(loadAgg(specs, spec)) : undefined
    // ADR-0008: CEO oturumu yeter (`session`); passkey yalnız politika kipi `webauthn` ise şart (domain `webauthn_required` ile reddeder).
    const needPasskey = cur.auth_mode === 'webauthn'
    const route = unwrap(routeApproval(domainApproval(cur), dspec, input.decision, input.note ?? '', ctx.principal, input.assertion !== undefined || !needPasskey))
    const fresh = (): ApprovalRow => specs.rawApproval(cur.id)!
    if (route.route === 'sign') {
      if (input.versionN === undefined || input.bodyHash === undefined) throw validation({ path: input.versionN === undefined ? 'versionN' : 'bodyHash', code: 'required' })
      const w = await this.specSvc.sign(ctx, spec!.id, null, { versionN: input.versionN, bodyHash: input.bodyHash, ...(input.nonce !== undefined ? { nonce: input.nonce } : {}), ...(input.assertion !== undefined ? { assertion: input.assertion } : {}) }, input.note)
      const row = fresh()
      return { auditId: w.auditId, value: { row, body: mapApproval(row) } }
    }
    if (route.route === 'request_change') {
      const w = await this.specSvc.requestChange(ctx, spec!.id, { reason: route.reason }, null)
      const row = fresh()
      return { auditId: w.auditId, value: { row, body: mapApproval(row) } }
    }
    // Zarf (push, deploy, silme): CEO oturumu yeter; `webauthn` kipinde onay ve ret passkey ister (challenge karar yönünü de bağlar).
    if (ctx.principal.kind !== 'ceo' || !ctx.principal.sessionId) throw new AppError(401, 'unauthenticated', 'Unauthenticated', 'A signed-in session is required.')
    const sessionId = ctx.principal.sessionId
    const proof = await proveStep({
      require: needPasskey,
      assertion: input.assertion,
      nonce: input.nonce,
      verify: (assertion, nonce) => this.d.identity.verifyBound({ sessionId, nonce, subjectType: 'approval', subjectId: cur.id, purpose: 'approve', recompute: (n) => this.challenge(cur, input.decision, n), assertion }),
    })
    const credentialId = proof.method === 'passkey' ? proof.credentialId : null
    const written = this.d.uow.write(ctx, (tx) => {
      const now = clock.nowIso()
      const again = specs.approvalByRef(scope.forWriteGuard(), ref)
      if (!again) throw notFound()
      this.d.repo.guardProjectWrite(again.project_id)
      assertMatch(match, again)
      if (again.status !== 'pending') throw ruleViolation('approval_stale', `${again.key} zaten karara bağlanmış.`)
      specs.updateApproval(cur.id, { status: input.decision, decided_by: 'ceo', decided_at: now, decision_note: input.note ?? null, assertion_json: proof.method === 'passkey' ? JSON.stringify(input.assertion) : null }, now)
      this.d.notifications.markRecordRead('approval', cur.id, ['onay'])
      tx.audit(
        { action: 'decideApproval', recordType: 'approval', recordId: cur.id, ...auditDiff({ status: 'pending' }, { status: input.decision, noteHash: input.note ? sha256Hex(input.note) : null }), summary: `${cur.key} ${input.decision === 'approved' ? 'onaylandı' : 'reddedildi'} (${cur.type})`, payload: { type: cur.type, authMode: proof.method, credentialId } },
        { anchor: true },
      )
      const row = fresh()
      return { row, body: mapApproval(row) }
    })
    // Onay satırı kalıcı; şimdi (ve yalnız şimdi) yan etkiler. Hata kararı geri almaz, kendi kaydına yazılır.
    await this.runHooks(cur.id, input.decision, cur.key)
    return written
  }
}

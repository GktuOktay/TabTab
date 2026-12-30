import { namedScopeAsync } from '../work/named-scope.js'
import type { z } from 'zod'
import type { CreateSpecFromDecisionInput, GateResultInput, ReviseSpecInput, SetLaneInput, SignSpecInput } from '@tabtab/api-contract'
import {
  AGENCY_GATE_AGENT_ID,
  buildSpecFromDecision,
  canSign,
  checkLink,
  defaultGates,
  hashBody,
  keyFor,
  needsSignApproval,
  planAddGate,
  planCloseFinding,
  planGate,
  planReject,
  planRequestChange,
  planRevise,
  planSetLane,
  planSign,
  planSubmit,
  sha256Hex,
  signChallenge,
  type GateName,
  type Principal,
  type SignatureSource,
  type Spec as DSpec,
} from '@tabtab/domain'
import { effectivePolicyModeAsync } from '../approvals/policy.js'
import { assertionMissing, proveStep } from '../core/assertion.js'
import type { CoreDeps } from '../core/deps.js'
import { notFound, ruleViolation, unwrap, validation } from '../core/errors.js'
import { assertMatch, type IfMatch } from '../core/etag.js'
import { orderLen, type ListExtras } from '../core/listfilter.js'
import { assertCursorShape, type Page } from '../core/paging.js'
import { Scope } from '../core/scope.js'
import { nextCounterAsync } from '../core/rowops.js'
import type { Written, WriteCtx } from '../core/tx.js'
import { AppError, denyToError } from '../http/problem.js'
import { actorLabel, auditDiff, guardProjectWriteAsync } from '../work/common.js'
import { diffLines, type DiffLine } from './diff.js'
import { mapSpec, signatureMethod, signatureView, type SignatureView, type SpecView } from './mappers.js'
import { sessionClientData, sessionDigest } from './session-proof.js'
import { issueWorld, loadAggAsync, pendingSignApprovals, toDomain, type SpecAgg } from './model.js'
import { SEVERITY_TO_DB, SSORT, type ApprovalRow, type SpecRepo, type SpecRow } from './repo.js'

// Spec (T-19, T-20): durum makinesi §20.1, sürüm (değişmez `spec_version`), kapı sonucu (sürüme bağlı), bulgu, revize
// (imza düşer, kapılar `pending`, bağlı işler engel kaydıyla `blocked`), değişiklik isteği, ret, lane, karardan spec, imza.
// Kurallar `packages/domain/src/rules/specs.ts`'dedir; burası okur, çağırır, yazar ve denetler. İmza (`sign`) tek yoldur:
// `/specs/{id}/sign` ve imza türü onay kararı aynı fonksiyonu çağırır (§20.11).

const tokenOf = (p: Principal): string | null => (p.kind === 'agent' ? p.tokenId : null)
const sys = Scope.of({ kind: 'system', job: 'spec' })

const ceoSession = (p: Principal): string => {
  // K-1: CEO eylemleri ajan/sistem için oturum sorulmadan 403 (KA-12); yalnız oturumsuz CEO 401.
  if (p.kind !== 'ceo') throw new AppError(403, 'agent_not_allowed', 'Forbidden', 'Only the CEO can perform this action.')
  if (!p.sessionId) throw new AppError(401, 'unauthenticated', 'Unauthenticated', 'A signed-in session is required.')
  return p.sessionId
}

export const signedInGit = (): AppError => ruleViolation('signature_source_git', "Bu projede spec imzası git'te atılır.")

export interface SignResult {
  row: SpecRow
  signature: SignatureView
  unblocked: string[]
}

/** İmza kaynağı yalnız müşteri görünümünde olmayan CEO oturumuna döner ve süzülür. */
const ceoView = (p: Principal): boolean => p.kind === 'ceo' && !p.customerView

export class SpecService {
  constructor(private readonly d: CoreDeps) {
    // `/sign/options` konusu `spec` (§10.3): ön kontrol (aşama, kapılar, bulgu, sürüm güncel) sonra challenge.
    d.sign.register('spec', (req) => {
      if (req.versionN === undefined) throw validation({ path: 'versionN', code: 'required' })
      return this.signSubject(req.subjectId, req.versionN)
    })
  }

  private get specs(): SpecRepo {
    return this.d.specs
  }

  private get repo() {
    return this.d.repo
  }

  /** İmza konusu: `spec` ve (imza onayı için) `approval` aynı challenge'ı kullanır; satır konusu hep `spec`'tir. */
  async signSubject(ref: string, versionN: number) {
    const row = await this.specs.specByRef(sys, ref)
    if (!row) throw notFound()
    await guardProjectWriteAsync(this.repo, row.project_id) // arşivli projede nonce üretilmeden 409 (K-2)
    if (row.signature_source === 'git') throw signedInGit()
    const agg = await loadAggAsync(this.specs, row)
    const bodyHash = agg.ver.body_hash
    const r = canSign(toDomain(agg), { kind: 'ceo', sessionId: '', customerView: false }, { assertion: true, expectedVersion: String(versionN), expectedBodyHash: versionN === row.current_version ? bodyHash : '' })
    if (!r.ok) throw denyToError(r)
    return { subjectType: 'spec', subjectId: row.id, versionN, bodyHash, challenge: (nonce: string) => signChallenge({ specId: row.id, versionN, bodyHash, nonce }) }
  }

  /* ===================== okuma ===================== */

  private async view(p: Principal, row: SpecRow, scope: Scope = Scope.of(p)): Promise<SpecView & { signatureSource?: SignatureSource }> {
    const v = await mapSpec(this.specs, this.repo, scope, row)
    return ceoView(p) ? { ...v, signatureSource: row.signature_source ?? 'tabtab' } : v
  }

  async list(p: Principal, q: ListExtras & { project?: string[] | undefined; status?: string[] | undefined; lane?: number[] | undefined; openFindings?: boolean | undefined; signatureSource?: SignatureSource | undefined; cursor?: string | undefined; limit?: number | undefined }): Promise<Page<SpecView>> {
    if (q.signatureSource && !ceoView(p)) throw new AppError(403, 'agent_not_allowed', 'Forbidden', 'Only the CEO can perform this action.')
    assertCursorShape(q.cursor, orderLen(q.sort, SSORT))
    const { scope, ids } = await namedScopeAsync(this.repo, p, q.project)
    const page = await this.specs.listSpecs(scope, { ...q, projects: ids })
    return { ...page, items: await Promise.all(page.items.map((r) => this.view(p, r, scope))) }
  }

  private async must(p: Principal, ref: string): Promise<SpecRow> {
    const row = await this.specs.specByRef(Scope.of(p).withArchived(), ref) // kayıt kimliğiyle açma (REQ-4)
    if (!row) throw notFound()
    return row
  }

  async get(p: Principal, ref: string): Promise<{ row: SpecRow; body: SpecView }> {
    const row = await this.must(p, ref)
    return { row, body: await this.view(p, row, Scope.of(p).withArchived()) }
  }

  async versions(p: Principal, ref: string) {
    const row = await this.must(p, ref)
    return (await this.specs.versionsOf(row.id)).map((v) => ({ n: v.n, label: v.label, bodyHash: v.body_hash, summary: v.summary, author: v.author, createdAt: v.created_at }))
  }

  async version(p: Principal, ref: string, n: number) {
    const row = await this.must(p, ref)
    const v = await this.specs.versionOf(row.id, n)
    if (!v) throw notFound()
    return { n: v.n, label: v.label, body: v.body, bodyHash: v.body_hash, summary: v.summary, author: v.author, createdAt: v.created_at }
  }

  async signatures(p: Principal, ref: string) {
    const row = await this.must(p, ref)
    const agg = await loadAggAsync(this.specs, row)
    return Promise.all(
      agg.sigs.map(async (s) => {
        const v = await signatureView(this.specs, agg, s)
        return { versionN: s.version_n, bodyHash: s.body_hash, signedAt: s.at, method: signatureMethod(s), rpId: s.rp_id, origin: s.origin, signatureValid: v.signatureValid, credentialRevoked: v.credentialRevoked, revokedAt: s.revoked_at, revokedReason: s.revoked_reason }
      }),
    )
  }

  /** İmza ekranı için önceki sürümle fark (§T-20): varsayılan `güncel-1 → güncel`; önceki yoksa tüm satırlar eklenmiş. */
  async diff(p: Principal, ref: string, q: { from?: number | undefined; to?: number | undefined }) {
    const row = await this.must(p, ref)
    const to = await this.specs.versionOf(row.id, q.to ?? row.current_version)
    if (!to) throw notFound()
    const fromN = q.from ?? to.n - 1
    const from = fromN >= 1 ? await this.specs.versionOf(row.id, fromN) : null
    if (q.from !== undefined && !from) throw notFound()
    const lines: DiffLine[] = from ? diffLines(from.body, to.body) : to.body.split('\n').map((text) => ({ op: 'add' as const, text }))
    const meta = (v: { n: number; label: string; body_hash: string }) => ({ n: v.n, label: v.label, bodyHash: v.body_hash })
    return { specId: row.id, from: from ? meta(from) : null, to: meta(to), lines }
  }

  /* ===================== karardan spec (K-18, K-32) ===================== */

  async createFromDecision(ctx: WriteCtx, decisionRef: string, input: z.infer<typeof CreateSpecFromDecisionInput>): Promise<Written<{ row: SpecRow; view: SpecView }>> {
    const { clock, ids } = this.d
    const { repo, specs } = this
    const questions = this.d.questions
    const w = await this.d.uow.writeAsync(ctx, async (tx) => {
      const scope = Scope.of(ctx.principal)
      const dec = await questions.decisionByRef(scope.forWriteGuard(), decisionRef)
      if (!dec) throw notFound()
      await guardProjectWriteAsync(repo, dec.project_id)
      const now = clock.nowIso()
      const n = await nextCounterAsync(this.d.db, '*', 'spec')
      const built = unwrap(
        buildSpecFromDecision(
          { id: dec.id, key: dec.key, title: dec.title, status: dec.status, projectId: dec.project_id, phaseId: dec.phase_id, options: (await questions.decisionOptions(dec.id)).map((o) => ({ id: o.id, label: o.label })), chosenOptionId: dec.chosen_option_id },
          { ...(input.title !== undefined ? { title: input.title } : {}), ...(input.body !== undefined ? { body: input.body } : {}), ...(input.lane !== undefined ? { lane: input.lane } : {}) },
          ctx.principal,
          n,
          now,
        ),
      ).spec
      const id = ids.next('sp')
      const by = actorLabel(ctx.principal)
      const hash = hashBody(built.body)
      await specs.insertSpec({
        id,
        key: keyFor.spec(n),
        project_id: dec.project_id,
        phase_id: dec.phase_id,
        title: built.title,
        status: 'draft',
        visibility: 'internal',
        created_at: now,
        updated_at: now,
        version: 1,
        archived_at: null,
        created_by: by,
        lane: built.lane,
        current_version: 1,
        version_label: '0.1',
        decision_id: dec.id,
        author: by,
      })
      await specs.insertVersion({ spec_id: id, n: 1, label: '0.1', body: built.body, body_hash: hash, summary: `${dec.key} kararından oluşturuldu`, author: by, author_token_id: tokenOf(ctx.principal), created_at: now })
      for (const g of defaultGates(built.lane)) await specs.upsertGate(id, g.name, g.status !== 'na', 'lane')
      unwrap(checkLink('decision', 'spec', 'derives'))
      await repo.insertLink2(ids.next('lk'), 'decision', dec.id, 'spec', id, 'derives', by, now)
      await tx.audit({ action: 'createSpecFromDecision', recordType: 'spec', recordId: id, ...auditDiff(null, { key: keyFor.spec(n), decision: dec.key, lane: built.lane, versionN: 1, bodyHash: hash }), summary: `Spec oluşturuldu: ${keyFor.spec(n)} (${dec.key})` })
      return (await specs.rawSpec(id))!
    })
    return { auditId: w.auditId, value: { row: w.value, view: await this.view(ctx.principal, w.value) } }
  }

  /* ===================== sign-approval yardımcıları ===================== */

  /** Spec `awaiting_signature`'a her girişte bir `imza` onayı (§20.1 tek davranış); zaten bekleyen varsa açılmaz. */
  async openSignApproval(spec: SpecRow, versionN: number, by: string): Promise<ApprovalRow | null> {
    const { clock, ids, notifications } = this.d
    const { specs, repo } = this
    if (!needsSignApproval({ id: spec.id }, await pendingSignApprovals(specs, spec.id))) return null
    const project = (await repo.projectByRef(sys, spec.project_id))!
    // spec-0046 REQ-6: kartın açıldığı tek yer; git kipinde hiçbir yoldan kart açılmaz.
    if (project.spec_signature_source === 'git') return null
    const now = clock.nowIso()
    const n = await nextCounterAsync(this.d.db, spec.project_id, 'approval')
    const row: ApprovalRow = {
      id: ids.next('ap'),
      key: keyFor.approval(project.code, n),
      project_id: spec.project_id,
      phase_id: spec.phase_id,
      title: `imza: ${spec.key} v${versionN}`.slice(0, 200),
      status: 'pending',
      visibility: 'internal',
      created_at: now,
      updated_at: now,
      version: 1,
      archived_at: null,
      created_by: by,
      type: 'imza',
      action: `${spec.key} sürüm ${versionN} imzalanacak`,
      impact: 'İmza sonrası bu spec’e bağlı işler başlayabilir.',
      reversible: 1,
      evidence: '[]',
      requested_by: by,
      spec_id: spec.id,
      version_n: versionN,
      decided_by: null,
      decided_at: null,
      decision_note: null,
      assertion_json: null,
    }
    await specs.insertApproval(row)
    await notifications.notifyAsync({ event: 'sign_opened', title: `İmza bekliyor: ${spec.key} v${versionN}`, meta: `${by} · ${row.key}`, projectId: spec.project_id, record: { type: 'approval', id: row.id, visibility: 'internal' }, toPath: '/onaylar', internalTitle: true })
    return row
  }

  private async rejectApprovals(ids: readonly string[], note: string, now: string): Promise<void> {
    for (const id of ids) {
      const ap = (await this.specs.rawApproval(id))!
      await this.specs.updateApproval(id, { status: 'rejected', decided_by: 'ceo', decided_at: now, decision_note: note }, now, ap.version)
      await this.d.notifications.markRecordReadAsync('approval', id, ['onay'])
    }
  }

  /* ===================== gönderme (SP-8) ===================== */

  async submit(ctx: WriteCtx, ref: string, match: IfMatch): Promise<Written<{ row: SpecRow; view: SpecView }>> {
    const { specs } = this
    const { clock } = this.d
    const w = await this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await specs.specByRef(Scope.of(ctx.principal).forWriteGuard(), ref)
      if (!cur) throw notFound()
      await guardProjectWriteAsync(this.repo, cur.project_id)
      assertMatch(match, cur)
      const agg = await loadAggAsync(specs, cur)
      const plan = unwrap(planSubmit(toDomain(agg), ctx.principal))
      await specs.update(cur.id, { status: plan.status }, clock.nowIso(), cur.version)
      const ap = plan.openApproval ? await this.openSignApproval(cur, cur.current_version, actorLabel(ctx.principal)) : null
      await tx.audit({ action: 'submitSpec', recordType: 'spec', recordId: cur.id, ...auditDiff({ status: cur.status }, { status: plan.status }), summary: `${cur.key} gönderildi (${plan.status})`, ...(ap ? { payload: { approval: ap.key } } : {}) })
      return (await specs.rawSpec(cur.id))!
    })
    return { auditId: w.auditId, value: { row: w.value, view: await this.view(ctx.principal, w.value) } }
  }

  /* ===================== revize (K-6, F-2) ===================== */

  async revise(ctx: WriteCtx, ref: string, input: z.infer<typeof ReviseSpecInput>, match: IfMatch): Promise<Written<{ row: SpecRow; body: { n: number; status: 'review' | 'awaiting_signature'; signatureRevoked: boolean; reblocked: string[] } }>> {
    const { specs, repo } = this
    const { clock, ids } = this.d
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await specs.specByRef(Scope.of(ctx.principal).forWriteGuard(), ref)
      if (!cur) throw notFound()
      await guardProjectWriteAsync(repo, cur.project_id)
      assertMatch(match, cur)
      const agg = await loadAggAsync(specs, cur)
      const dom = toDomain(agg)
      const issues = await issueWorld(specs, cur)
      const now = clock.nowIso()
      const plan = unwrap(planRevise(dom, { body: input.body, note: input.note }, ctx.principal, { specs: [dom], issues, approvals: await pendingSignApprovals(specs, cur.id) }, now))
      const n = cur.current_version + 1
      const hash = hashBody(plan.body)
      const by = actorLabel(ctx.principal)
      await specs.insertVersion({ spec_id: cur.id, n, label: `0.${n}`, body: plan.body, body_hash: hash, summary: plan.note, author: by, author_token_id: tokenOf(ctx.principal), created_at: now })
      if (plan.signatureRevoked) await specs.revokeSignatures(cur.id, plan.note, now)
      await specs.update(cur.id, { current_version: n, version_label: `0.${n}`, status: plan.status }, now, cur.version)
      await this.rejectApprovals(plan.closeApprovalIds, 'superseded_by_version', now)
      const reblocked: string[] = []
      const keys: string[] = []
      for (const b of plan.reblock) {
        const issue = issues.find((i) => i.id === b.id)!
        const blocked = (await repo.stateBySlug(issue.projectId, 'blocked'))!
        await specs.setIssueBlock(b.id, { status: 'blocked', stateId: blocked.id, blockedBy: cur.id, prev: b.prev }, now)
        await repo.insertActivity({ id: ids.next('ac'), issue_id: b.id, at: now, actor: by, kind: 'updated', field: 'status', from: b.prev, to: 'blocked', text: null, visibility: issue.visibility })
        reblocked.push(b.id)
        keys.push(issue.key)
      }
      const ap = plan.openApproval ? await this.openSignApproval({ ...cur, current_version: n }, n, by) : null
      await this.d.notifications.notifyAsync({ event: 'info', title: `${cur.key} yeni sürüm: v${n}${plan.signatureRevoked ? ' (imza düştü)' : ''}`, meta: by, projectId: cur.project_id, record: { type: 'spec', id: cur.id, visibility: cur.visibility }, toPath: '/spec', internalTitle: true })
      await tx.audit({
        action: 'reviseSpec',
        recordType: 'spec',
        recordId: cur.id,
        ...auditDiff({ versionN: cur.current_version, bodyHash: agg.ver.body_hash, status: cur.status }, { versionN: n, bodyHash: hash, status: plan.status }),
        summary: `${cur.key} sürüm ${n}${plan.signatureRevoked ? ' (imza düştü)' : ''}`,
        payload: { signatureRevoked: plan.signatureRevoked, reblocked: keys, doneIssuesUnaffected: plan.doneIssuesUnaffected, ...(ap ? { approval: ap.key } : {}), noteHash: sha256Hex(plan.note) },
      })
      return { row: (await specs.rawSpec(cur.id))!, body: { n, status: plan.status, signatureRevoked: plan.signatureRevoked, reblocked } }
    })
  }

  /* ===================== kapı sonucu (K-7, K-8, K-12) ===================== */

  async passGate(ctx: WriteCtx, ref: string, versionN: number, gate: GateName, input: z.infer<typeof GateResultInput>): Promise<Written<{ row: SpecRow; view: SpecView }>> {
    const { specs } = this
    const { clock, ids } = this.d
    const w = await this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await specs.specByRef(Scope.of(ctx.principal).forWriteGuard(), ref)
      if (!cur) throw notFound()
      await guardProjectWriteAsync(this.repo, cur.project_id)
      const agg = await loadAggAsync(specs, cur)
      const who = actorLabel(ctx.principal)
      // K-8(a) genişletmesi: güncel sürümü yazan ajan da kapı yazamaz (revize eden `spec.author`'dan farklı olabilir).
      if (agg.ver.author === who) throw new AppError(403, 'self_review', 'Forbidden', `${who} yazdığı ${cur.key} için kapı sonucu yazamaz.`)
      // REQ-12: agency-gate sonucu rapor özetsiz reddedilir (422, yazım yok).
      const isAgencyGate = ctx.principal.kind === 'agent' && ctx.principal.agentId === AGENCY_GATE_AGENT_ID
      if (isAgencyGate && !input.reportSha256) throw new AppError(422, 'validation_failed', 'Validation failed', 'Request validation failed.', { errors: [{ path: 'reportSha256', message: 'required for agency-gate (64 lowercase hex)' }] })
      const plan = unwrap(planGate(toDomain(agg), { gate, result: input.status, ...(input.findings ? { findings: input.findings } : {}), expectedVersion: String(versionN) }, ctx.principal, ids))
      const now = clock.nowIso()
      const resultId = ids.next('gr')
      await specs.insertGateResult({ id: resultId, spec_id: cur.id, version_n: cur.current_version, gate, status: input.status, by: who, token_id: tokenOf(ctx.principal), at: now, note: input.note ?? null, report_sha256: input.reportSha256 ?? null })
      await specs.closeGateFindings(cur.id, gate, resultId, now)
      for (const f of (input.findings ?? []).filter((x) => x.text.trim())) await specs.insertFinding({ id: ids.next('fd'), spec_id: cur.id, version_n: cur.current_version, gate, severity: SEVERITY_TO_DB[f.severity], text: f.text.trim(), open: 1 })
      await specs.update(cur.id, plan.complete ? { status: 'awaiting_signature' } : {}, now, cur.version)
      const ap = plan.complete ? await this.openSignApproval(cur, cur.current_version, who) : null
      // KA-35: farklı token'larla yazılmış spec + kapı aynı OS kullanıcısındadır (B-1); uyarı satırı.
      const authorToken = agg.ver.author_token_id
      if (!isAgencyGate && authorToken && ctx.principal.kind === 'agent' && ctx.principal.tokenId !== authorToken) {
        await tx.audit({ action: 'gateTokenWarning', recordType: 'spec', recordId: cur.id, summary: `${cur.key}: spec ve ${gate} kapısı farklı token'larla yazıldı (aynı OS kullanıcısı)`, payload: { gate, gateTokenId: ctx.principal.tokenId, authorTokenId: authorToken } })
      }
      await tx.audit({
        action: 'passGate',
        recordType: 'spec',
        recordId: cur.id,
        ...auditDiff({ [gate]: plan.previous, status: cur.status }, { [gate]: input.status, status: plan.status }),
        summary: `${cur.key} ${gate}: ${input.status}${plan.complete ? ' (imza bekliyor)' : ''}`,
        payload: { versionN: cur.current_version, findings: (input.findings ?? []).length, ...(input.reportSha256 ? { reportSha256: input.reportSha256 } : {}), ...(ctx.principal.kind === 'agent' && !isAgencyGate ? { legacyGateToken: true } : {}), ...(ap ? { approval: ap.key } : {}) },
      })
      return (await specs.rawSpec(cur.id))!
    })
    return { auditId: w.auditId, value: { row: w.value, view: await this.view(ctx.principal, w.value) } }
  }

  /** Bulgu kapatma (§20.1): CEO ya da bulguyu açan kapı kapsamı; yalnız güncel sürüm bulguları. */
  async closeFinding(ctx: WriteCtx, ref: string, findingId: string, input: { note: string }, authorizeGate: (gate: GateName, projectId: string) => void): Promise<Written<{ row: SpecRow; view: SpecView }>> {
    const { specs } = this
    const { clock } = this.d
    const w = await this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await specs.specByRef(Scope.of(ctx.principal).forWriteGuard(), ref)
      if (!cur) throw notFound()
      await guardProjectWriteAsync(this.repo, cur.project_id)
      const agg = await loadAggAsync(specs, cur)
      const f = agg.findings.find((x) => x.id === findingId)
      if (f) authorizeGate(f.gate, cur.project_id)
      // spec-0040 REQ-9: agency-gate dışındaki kapı tokenı kendi yazdığı spec'in bulgusunu kapatamaz.
      const p = ctx.principal
      if (p.kind === 'agent' && p.agentId !== AGENCY_GATE_AGENT_ID && (cur.author === p.agentId || agg.ver.author === p.agentId || agg.ver.author_token_id === p.tokenId))
        throw new AppError(403, 'self_review', 'Forbidden', `${p.agentId} yazdığı ${cur.key} için bulgu kapatamaz.`)
      const dom = toDomain(agg)
      // Önceki sürüm bulgusu güncel sürümde kapatılamaz (§20.1): bulunamayan gibi `wrong_stage`.
      if (f && f.version_n !== cur.current_version) throw new AppError(409, 'rule_violation', 'Rule violation', 'The finding belongs to a previous version.', { subcode: 'wrong_stage' })
      unwrap(planCloseFinding(dom, findingId, input.note))
      await specs.closeFinding(findingId, actorLabel(ctx.principal), clock.nowIso())
      await specs.update(cur.id, {}, clock.nowIso(), cur.version)
      await tx.audit({ action: 'closeFinding', recordType: 'spec', recordId: cur.id, before: JSON.stringify({ findingId, open: true }), after: JSON.stringify({ findingId, open: false, noteHash: sha256Hex(input.note) }), summary: `${cur.key} bulgusu kapatıldı` })
      return (await specs.rawSpec(cur.id))!
    })
    return { auditId: w.auditId, value: { row: w.value, view: await this.view(ctx.principal, w.value) } }
  }

  /* ===================== değişiklik isteği ve ret (K-9, K-10) ===================== */

  async requestChange(ctx: WriteCtx, ref: string, input: { reason: string }, match: IfMatch | null, approval?: { id: string; match: IfMatch }): Promise<Written<{ row: SpecRow; view: SpecView }>> {
    return this.decide(ctx, ref, input.reason, match, 'request', approval)
  }

  async reject(ctx: WriteCtx, ref: string, input: { reason: string }, match: IfMatch | null): Promise<Written<{ row: SpecRow; view: SpecView }>> {
    return this.decide(ctx, ref, input.reason, match, 'reject')
  }

  private async decide(ctx: WriteCtx, ref: string, reason: string, match: IfMatch | null, kind: 'request' | 'reject', approval?: { id: string; match: IfMatch }): Promise<Written<{ row: SpecRow; view: SpecView }>> {
    const { specs, repo } = this
    const { clock, ids } = this.d
    const w = await this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await specs.specByRef(Scope.of(ctx.principal).forWriteGuard(), ref)
      if (!cur) throw notFound()
      await guardProjectWriteAsync(repo, cur.project_id)
      if (match) assertMatch(match, cur)
      // Onay kutusundan gelen ret: karara bağlanan onay, yazma bağlantısında yeniden okunur.
      if (approval) {
        const ap = (await specs.rawApproval(approval.id))!
        assertMatch(approval.match, ap)
        if (ap.status !== 'pending' || ap.version_n !== cur.current_version) throw ruleViolation('approval_stale', `${ap.key} artık güncel değil.`)
      }
      const dom = toDomain(await loadAggAsync(specs, cur))
      const approvals = await pendingSignApprovals(specs, cur.id)
      const plan = unwrap(kind === 'request' ? planRequestChange(dom, reason, ctx.principal, approvals) : planReject(dom, reason, ctx.principal, approvals))
      const now = clock.nowIso()
      await specs.update(cur.id, { status: plan.status }, now, cur.version)
      await this.rejectApprovals(plan.rejectApprovalIds, plan.note, now)
      const label = kind === 'request' ? 'Değişiklik istendi' : 'Spec reddedildi'
      await repo.insertComment({ id: ids.next('cm'), record_type: 'spec', record_id: cur.id, author: 'ceo', text: `${label}: ${plan.note}`.slice(0, 5000), at: now, visibility: 'internal' })
      await this.d.notifications.notifyAsync({ event: 'info', title: `${label}: ${cur.key}`, meta: 'ceo', projectId: cur.project_id, record: { type: 'spec', id: cur.id, visibility: cur.visibility }, toPath: '/spec', internalTitle: true })
      await tx.audit({ action: kind === 'request' ? 'requestSpecChange' : 'rejectSpec', recordType: 'spec', recordId: cur.id, ...auditDiff({ status: cur.status }, { status: plan.status }), reason: plan.note, summary: `${cur.key}: ${label.toLowerCase()}` })
      return (await specs.rawSpec(cur.id))!
    }, { critical: true })
    return { auditId: w.auditId, value: { row: w.value, view: await this.view(ctx.principal, w.value) } }
  }

  /* ===================== lane ve kapı ekleme ===================== */

  async setLane(ctx: WriteCtx, ref: string, input: z.infer<typeof SetLaneInput>, match: IfMatch): Promise<Written<{ row: SpecRow; view: SpecView }>> {
    const { specs } = this
    const { clock } = this.d
    const w = await this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await specs.specByRef(Scope.of(ctx.principal).forWriteGuard(), ref)
      if (!cur) throw notFound()
      await guardProjectWriteAsync(this.repo, cur.project_id)
      assertMatch(match, cur)
      const agg = await loadAggAsync(specs, cur)
      const dom = toDomain(agg)
      const plan = unwrap(planSetLane(dom, input.lane, ctx.principal))
      const added = new Set((await specs.gatesOf(cur.id)).filter((g) => g.source === 'added' && g.required === 1).map((g) => g.gate))
      for (const g of plan.gates) {
        if (added.has(g.name)) continue
        await specs.upsertGate(cur.id, g.name, g.status !== 'na', 'lane')
      }
      // `draft` taslak kalır; `review` kapıların yeni kümesine göre `review` ya da (küme boş/hepsi geçti, açık bulgu yok) `awaiting_signature` olur.
      const nd = toDomain(await loadAggAsync(specs, cur))
      const done = nd.gates.every((g) => g.status === 'na' || g.status === 'passed') && nd.findings.every((f) => !f.open)
      const status = cur.status === 'draft' ? 'draft' : done ? 'awaiting_signature' : 'review'
      await specs.update(cur.id, { lane: input.lane, status }, clock.nowIso(), cur.version)
      const ap = status === 'awaiting_signature' ? await this.openSignApproval(cur, cur.current_version, actorLabel(ctx.principal)) : null
      await tx.audit({ action: 'setLane', recordType: 'spec', recordId: cur.id, ...auditDiff({ lane: cur.lane, status: cur.status }, { lane: input.lane, status }), summary: `${cur.key} lane ${cur.lane} → ${input.lane}`, ...(ap ? { payload: { approval: ap.key } } : {}) })
      return (await specs.rawSpec(cur.id))!
    })
    return { auditId: w.auditId, value: { row: w.value, view: await this.view(ctx.principal, w.value) } }
  }

  async addGate(ctx: WriteCtx, ref: string, gate: GateName): Promise<Written<{ row: SpecRow; view: SpecView }>> {
    const { specs } = this
    const w = await this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await specs.specByRef(Scope.of(ctx.principal).forWriteGuard(), ref)
      if (!cur) throw notFound()
      await guardProjectWriteAsync(this.repo, cur.project_id)
      if (ctx.principal.kind === 'agent' && cur.author !== ctx.principal.agentId) throw new AppError(403, 'agent_not_allowed', 'Forbidden', `Ajan (${ctx.principal.agentId}) yalnız kendi yazdığı spec'e kapı ekleyebilir.`)
      unwrap(planAddGate(toDomain(await loadAggAsync(specs, cur)), gate))
      await specs.upsertGate(cur.id, gate, true, 'added')
      await tx.audit({ action: 'addGate', recordType: 'spec', recordId: cur.id, after: JSON.stringify({ gate }), summary: `${cur.key} için ${gate} kapısı eklendi` })
      return cur
    })
    return { auditId: w.auditId, value: { row: w.value, view: await this.view(ctx.principal, w.value) } }
  }

  /* ===================== imza (K-4, K-5; tek yol) ===================== */

  /**
   * `/specs/{id}/sign` ve imza türü onay kararı aynı fonksiyondur (§20.11). Sıra: ön kontrol (canSign) → assertion
   * (challenge DB'deki güncel sürümden yeniden hesaplanır) → işlemde yeniden kontrol → imza yaz (TR-7), K-5, denetim + çapa.
   */
  async sign(ctx: WriteCtx, ref: string, match: IfMatch | null, input: z.infer<typeof SignSpecInput>, approvalNote?: string, opts: { method?: 'passkey' | 'demo' } = {}): Promise<Written<SignResult>> {
    const { clock, ids, config, notifications } = this.d
    const { specs, repo } = this
    const scope = Scope.of(ctx.principal)
    const sessionId = ceoSession(ctx.principal)
    const check = async (): Promise<SpecAgg> => {
      const cur = await specs.specByRef(scope.forWriteGuard(), ref)
      if (!cur) throw notFound()
      await guardProjectWriteAsync(repo, cur.project_id)
      if (cur.signature_source === 'git') throw signedInGit()
      if (match) assertMatch(match, cur)
      const agg = await loadAggAsync(specs, cur)
      unwrap(canSign(toDomain(agg), ctx.principal, { assertion: true, expectedVersion: String(input.versionN), expectedBodyHash: input.bodyHash }))
      return agg
    }
    const pre = await check()
    // ADR-0008: oturumlu süper admin imzalar; assertion gönderilmişse (isteğe bağlı passkey) doğrulanır. Politika `spec_sign = webauthn` ise assertion şart.
    const proof = await proveStep({
      require: (await effectivePolicyModeAsync(this.d.db, pre.row.project_id, 'spec_sign')).mode === 'webauthn',
      assertion: input.assertion,
      nonce: input.nonce,
      verify: (assertion, nonce) =>
        this.d.identity.verifyBound({
          sessionId,
          nonce,
          subjectType: 'spec',
          subjectId: pre.row.id,
          recompute: (n) => signChallenge({ specId: pre.row.id, versionN: pre.row.current_version, bodyHash: pre.ver.body_hash, nonce: n }),
          assertion,
        }),
    })
    const w = await this.d.uow.writeAsync(ctx, async (tx) => {
      const agg = await check()
      const cur = agg.row
      // Yazma koşulları: politika güncel, passkey etkin.
      if (proof.method === 'session' && (await effectivePolicyModeAsync(this.d.db, cur.project_id, 'spec_sign')).mode === 'webauthn') throw assertionMissing()
      if (proof.method === 'passkey' && !(await this.d.identity.isKnownCredential(proof.credentialId))) throw new AppError(422, 'assertion_invalid', 'Assertion invalid', 'The passkey assertion could not be verified.')
      const dom = toDomain(agg)
      const now = clock.nowIso()
      const issues = await issueWorld(specs, cur)
      const boundSpecIds = new Set<string>([cur.id])
      const impl = await specs.implementsMap(issues.map((i) => i.id))
      for (const i of issues) {
        if (i.specRef) boundSpecIds.add(i.specRef)
        for (const s of impl.get(i.id) ?? []) boundSpecIds.add(s)
      }
      const worldSpecs = (await repo.rawSpecs([...boundSpecIds])).map((s) => ({ id: s.id, key: s.key, status: s.signed ? 'signed' : s.status === 'rejected' ? 'rejected' : 'review', signatureSource: s.signature_source, links: { from: [], to: [] } }) as unknown as DSpec)
      const plan = planSign(dom, { specs: worldSpecs, issues, approvals: await pendingSignApprovals(specs, cur.id) }, now, proof.method)
      const sigId = ids.next('sg')
      // İmza satırı önce (TR-6: `todo|doing|review|done`'a dönen işler imzalı spec ister).
      if (proof.method === 'session') {
        const sessionHash = sha256Hex(sessionId)
        await specs.ensureSessionCredential(now)
        await specs.insertSignature({
          id: sigId,
          spec_id: cur.id,
          version_n: cur.current_version,
          body_hash: agg.ver.body_hash,
          credential_id: 'session',
          authenticator_data: Buffer.alloc(0),
          client_data_json: sessionClientData(sessionHash),
          sig: sessionDigest({ sessionHash, specId: cur.id, versionN: cur.current_version, bodyHash: agg.ver.body_hash, at: now }),
          nonce: sigId,
          rp_id: config.rpId,
          origin: config.origin,
          at: now,
          method: 'passkey',
          proof_kind: 'session',
        })
      } else {
        const assertion = proof.assertion
        await specs.insertSignature({
          id: sigId,
          spec_id: cur.id,
          version_n: cur.current_version,
          body_hash: agg.ver.body_hash,
          credential_id: assertion.id,
          authenticator_data: Buffer.from(assertion.response.authenticatorData, 'base64url'),
          client_data_json: Buffer.from(assertion.response.clientDataJSON, 'base64url'),
          sig: Buffer.from(assertion.response.signature, 'base64url'),
          nonce: input.nonce!,
          rp_id: config.rpId,
          origin: config.origin,
          at: now,
          // `demo`: yalnız demo-seed (HTTP/MCP yolu bu parametreyi hiç geçmez); gerçek imza `passkey` ya da `session`.
          method: opts.method ?? 'passkey',
          proof_kind: 'webauthn',
        })
      }
      await specs.update(cur.id, { status: 'signed' }, now, cur.version)
      const keyOf = new Map(issues.map((i) => [i.id, i.key]))
      for (const s of plan.issues) {
        const issue = issues.find((i) => i.id === s.id)!
        if (s.to !== null) {
          const st = (await repo.stateBySlug(issue.projectId, s.to))!
          await specs.setIssueBlock(s.id, { status: s.to, stateId: st.id, blockedBy: null, prev: null }, now)
          await repo.insertActivity({ id: ids.next('ac'), issue_id: s.id, at: now, actor: 'ceo', kind: 'updated', field: 'status', from: 'blocked', to: s.to, text: null, visibility: issue.visibility })
        } else await specs.setIssueBlock(s.id, { blockedBy: s.blockedBySpecId, prev: s.blockedPrevStatus }, now)
      }
      for (const id of plan.approveApprovalIds) {
        await specs.updateApproval(id, { status: 'approved', decided_by: 'ceo', decided_at: now, decision_note: approvalNote ?? null }, now, (await specs.rawApproval(id))!.version)
        await notifications.markRecordReadAsync('approval', id, ['onay'])
      }
      // K-5: açılan işlerin ilgili beklenenleri kapanır.
      for (const e of await specs.openExpectationsOfIssues(plan.unblocked)) {
        await specs.closeExpectation(e.id, 'Spec imzalandı; iş açıldı.', now, e.version)
        await notifications.markRecordReadAsync('expectation', e.id)
      }
      await notifications.notifyAsync({ event: 'info', title: `İmzalandı: ${cur.key} v${cur.current_version}`, meta: 'ceo', projectId: cur.project_id, record: { type: 'spec', id: cur.id, visibility: cur.visibility }, toPath: '/spec', internalTitle: true })
      await tx.audit(
        {
          action: 'signSpec',
          recordType: 'spec',
          recordId: cur.id,
          ...auditDiff({ status: cur.status }, { status: 'signed', versionN: cur.current_version, bodyHash: agg.ver.body_hash }),
          summary: `${cur.key} v${cur.current_version} imzalandı`,
          payload: { signatureId: sigId, method: proof.method === 'session' ? 'session' : (opts.method ?? 'passkey'), ...(proof.method === 'passkey' ? { credentialId: proof.credentialId } : {}), unblocked: plan.unblocked.map((i) => keyOf.get(i) ?? i) },
        },
        { anchor: true },
      )
      const row = (await specs.rawSpec(cur.id))!
      return { row, unblocked: plan.unblocked, agg: await loadAggAsync(specs, row) }
    }, { critical: true, ...(proof.method === 'passkey' ? { cls: 'guvenlik' as const } : {}) })
    const { agg } = w.value
    const sig = agg.active!
    return { auditId: w.auditId, value: { row: w.value.row, unblocked: w.value.unblocked, signature: await signatureView(specs, agg, sig) } }
  }
}


import type { z } from 'zod'
import type { SetSignatureSourceInput } from '@tabtab/api-contract'
import { signatureSourceChallenge, type Principal, type SignatureSource } from '@tabtab/domain'
import { effectivePolicyModeAsync } from '../approvals/policy.js'
import { assertionMissing, proveStep } from '../core/assertion.js'
import type { CoreDeps } from '../core/deps.js'
import { ruleViolation, validation } from '../core/errors.js'
import { bumpRowAsync } from '../core/rowops.js'
import { Scope } from '../core/scope.js'
import type { Written, WriteCtx } from '../core/tx.js'
import { AppError } from '../http/problem.js'
import { actorLabel, auditDiff, mustProjectAsync } from '../work/common.js'
import type { ProjectRow } from '../work/rows.js'
import type { SpecService } from './service.js'

// spec-0046 REQ-2..REQ-5: projenin spec imza kaynağı. Ayar yalnız burada değişir; retler yazmadan önce, yazma işleminin içinde denetlenir.

export interface SignatureSourceState {
  source: SignatureSource
  pendingApprovals: number
  awaitingSpecs: number
  affectedIssues: number
}

const sys = Scope.of({ kind: 'system', job: 'signature-source' })
const sourceOf = (p: ProjectRow): SignatureSource => p.spec_signature_source ?? 'tabtab'

/** Etkilenen süren iş: imzasız (ve reddedilmemiş) bir spec'e `spec_ref` ya da `implements` ile bağlı, arşivsiz iş. */
const AFFECTED_SQL = `SELECT COUNT(*) AS c FROM issue i WHERE i.status IN ('todo', 'doing', 'review') AND i.archived_at IS NULL AND EXISTS (
  SELECT 1 FROM spec s WHERE s.project_id = ? AND s.status NOT IN ('signed', 'rejected') AND (s.id = i.spec_ref
    OR EXISTS (SELECT 1 FROM record_link l WHERE l.kind = 'implements' AND l.from_type = 'spec' AND l.from_id = s.id AND l.to_type = 'issue' AND l.to_id = i.id)))`

export class SignatureSourceService {
  constructor(
    private readonly d: CoreDeps,
    private readonly specSvc: SpecService,
  ) {
    d.sign.register('signature_source', async (req) => {
      const to = req.bind?.signatureSource
      if (to !== 'tabtab' && to !== 'git') throw validation({ path: 'bind.signatureSource', code: 'required' })
      const project = await mustProjectAsync(d.repo, sys, req.subjectId) // arşivli projede nonce üretilmeden 409
      return { subjectId: project.id, bind: { signatureSource: to }, challenge: (nonce) => signatureSourceChallenge({ projectId: project.id, from: sourceOf(project), to, nonce }) }
    })
  }

  private async count(sql: string, projectId: string): Promise<number> {
    return ((await this.d.db.get(sql, [projectId])) as { c: number }).c
  }

  private async state(projectId: string, source: SignatureSource): Promise<SignatureSourceState> {
    return {
      source,
      pendingApprovals: await this.count("SELECT COUNT(*) AS c FROM approval a JOIN spec s ON s.id = a.spec_id WHERE a.type = 'imza' AND a.status = 'pending' AND s.project_id = ?", projectId),
      awaitingSpecs: await this.count("SELECT COUNT(*) AS c FROM spec WHERE project_id = ? AND status = 'awaiting_signature' AND archived_at IS NULL", projectId),
      affectedIssues: await this.count(AFFECTED_SQL, projectId),
    }
  }

  async get(p: Principal, ref: string): Promise<SignatureSourceState> {
    const project = await mustProjectAsync(this.d.repo, Scope.of(p).withArchived(), ref, { read: true })
    return await this.state(project.id, sourceOf(project))
  }

  async set(ctx: WriteCtx, ref: string, input: z.infer<typeof SetSignatureSourceInput>): Promise<Written<SignatureSourceState>> {
    const { db, repo, clock, identity, uow } = this.d
    const principal = ctx.principal
    if (principal.kind !== 'ceo' || !principal.sessionId) throw new AppError(401, 'unauthenticated', 'Unauthenticated', 'A signed-in session is required.')
    const sessionId = principal.sessionId
    const to = input.source
    const strict = async (id: string): Promise<boolean> => (await effectivePolicyModeAsync(db, id, 'spec_sign')).mode === 'webauthn'
    const before = await mustProjectAsync(repo, Scope.of(principal), ref) // arşivli: iki yönde de 409
    if (sourceOf(before) === to) return { auditId: null, value: await this.state(before.id, to) }
    const proof = await proveStep({
      require: await strict(before.id),
      assertion: input.assertion,
      nonce: input.nonce,
      verify: (assertion, nonce) =>
        identity.verifyBound({ sessionId, nonce, subjectType: 'signature_source', subjectId: before.id, recompute: (n) => signatureSourceChallenge({ projectId: before.id, from: sourceOf(before), to, nonce: n }), assertion }),
    })
    return await uow.writeAsync(ctx, async (tx) => {
      const project = await mustProjectAsync(repo, Scope.of(principal), before.id)
      const from = sourceOf(project)
      if (from === to) return await this.state(project.id, to)
      // Yazma koşulları: politika güncel, passkey etkin.
      if (proof.method === 'session' && (await strict(project.id))) throw assertionMissing()
      if (proof.method === 'passkey' && !(await identity.isKnownCredential(proof.credentialId))) throw new AppError(422, 'assertion_invalid', 'Assertion invalid', 'The passkey assertion could not be verified.')
      const state = await this.state(project.id, to)
      if (to === 'git') {
        if (state.pendingApprovals > 0) throw ruleViolation('signature_source_pending', `${project.code}: bekleyen spec imza onayı var.`)
        if (!(await db.get('SELECT 1 FROM git_connection WHERE project_id = ?', [project.id]))) throw new AppError(409, 'rule_violation', 'Rule violation', 'The project has no git connection.', { subcode: 'git_not_connected' })
      }
      await bumpRowAsync(db, 'project', project.id, { spec_signature_source: to }, clock.nowIso(), project.version)
      const opened: string[] = []
      if (to === 'tabtab') {
        const waiting = (await db.all("SELECT id FROM spec WHERE project_id = ? AND status = 'awaiting_signature' AND archived_at IS NULL ORDER BY created_at, id", [project.id])) as Array<{ id: string }>
        for (const w of waiting) {
          const spec = (await this.d.specs.rawSpec(w.id))!
          const card = await this.specSvc.openSignApproval(spec, spec.current_version, actorLabel(principal))
          if (card) opened.push(card.key)
        }
      }
      const effect =
        to === 'git'
          ? { unsignedSpecs: await this.count("SELECT COUNT(*) AS c FROM spec WHERE project_id = ? AND status NOT IN ('signed', 'rejected') AND archived_at IS NULL", project.id), affectedIssues: state.affectedIssues }
          : { openedApprovals: opened, runningIssues: state.affectedIssues }
      await tx.audit(
        { action: 'setSignatureSource', recordType: 'project', recordId: project.id, ...auditDiff({ source: from }, { source: to }), summary: `${project.code} imza kaynağı: ${from} → ${to}`, payload: { from, to, authMethod: proof.method, ...(proof.method === 'passkey' ? { credentialId: proof.credentialId } : {}), ...effect } },
        { anchor: true },
      )
      return await this.state(project.id, to)
    }, { critical: true, ...(proof.method === 'passkey' ? { cls: 'guvenlik' as const } : {}) })
  }
}

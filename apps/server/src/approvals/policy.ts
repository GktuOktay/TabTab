import type { z } from 'zod'
import type { SetApprovalPolicyInput } from '@tabtab/api-contract'
import { checkPolicyChange, effectiveMode, isImmutable, isPolicyKind, policyChallenge, POLICY_DEFAULT, POLICY_FLOOR, POLICY_KINDS, type Principal, type PolicyKind, type PolicyMode } from '@tabtab/domain'
import { proveStep } from '../core/assertion.js'
import type { CoreDeps } from '../core/deps.js'
import { notFound, unwrap, validation } from '../core/errors.js'
import { Scope } from '../core/scope.js'
import { asAsync, asyncOf, type AsyncDb } from '../db/async.js'
import type { Written, WriteCtx } from '../core/tx.js'
import { AppError } from '../http/problem.js'
import { auditDiff, mustProjectAsync } from '../work/common.js'

// Onay politikaları (WP-14, F-111). Politika = hangi eylem türü passkey ister / CEO oturum onayı ister / onaysız geçer. Okuma CEO ve ajanın
// (ajan salt okur: MCP `get_approval_policy`); değişiklik yalnız CEO + passkey (`setApprovalPolicy` C+W), denetlenir ve çapalanır.
// Alt sınır (domain `POLICY_FLOOR`) hem yazarken (422) hem değerlendirirken (`effectiveMode`) uygulanır.

interface PolicyRow {
  scope: string
  kind: PolicyKind
  mode: PolicyMode
  updated_at: string
}

const GLOBAL = '*'
const sys = Scope.of({ kind: 'system', job: 'policy' })

/** Bir proje (ya da genel) için etkin politika kipi; hem onay açılışı hem imza ucu (spec_sign) kullanır. */
export function effectivePolicyMode(db: CoreDeps['db'], projectId: string | null, kind: PolicyKind): { mode: PolicyMode; source: 'default' | 'global' | 'project' } {
  const get = (scope: string): PolicyMode | undefined => modeOf(db.prepare(MODE_SQL).get(scope, kind))
  return effectiveMode(kind, { global: get(GLOBAL), ...(projectId ? { project: get(projectId) } : {}) })
}

const MODE_SQL = 'SELECT mode FROM approval_policy WHERE scope = ? AND kind = ?'
const modeOf = (row: unknown): PolicyMode | undefined => (row as { mode: PolicyMode } | undefined)?.mode

export async function effectivePolicyModeAsync(db: AsyncDb, projectId: string | null, kind: PolicyKind): Promise<{ mode: PolicyMode; source: 'default' | 'global' | 'project' }> {
  const get = async (scope: string): Promise<PolicyMode | undefined> => modeOf(await db.get(MODE_SQL, [scope, kind]))
  const global = await get(GLOBAL)
  return effectiveMode(kind, { global, ...(projectId ? { project: await get(projectId) } : {}) })
}

export interface PolicyView {
  kind: PolicyKind
  mode: PolicyMode
  source: 'default' | 'global' | 'project'
  defaultMode: PolicyMode
  floor: PolicyMode
  immutable: boolean
  globalMode: PolicyMode | null
  projectMode: PolicyMode | null
  updatedAt: string | null
}

export class PolicyService {
  constructor(private readonly d: CoreDeps) {
    d.sign.register('policy', async (req) => {
      const [scope, kind] = (req.subjectId ?? '').split(':')
      const m = (req.bind as { policyMode?: string } | undefined)?.policyMode
      if (!scope || !kind || !isPolicyKind(kind) || (scope !== GLOBAL && !(await asAsync(this.d.repo).projectIdsByRefs(sys, [scope])).length)) throw notFound()
      if (m !== 'webauthn' && m !== 'session' && m !== 'auto' && m !== 'inherit') throw validation({ path: 'bind.policyMode', code: 'required' })
      return {
        subjectId: req.subjectId,
        bind: { policyMode: m },
        challenge: (nonce, bind) => policyChallenge({ scope, kind, mode: String((bind as { policyMode: string }).policyMode), nonce }),
      }
    })
  }

  private get db(): AsyncDb {
    return asyncOf(this.d.db)
  }

  private async rows(): Promise<PolicyRow[]> {
    return (await this.db.all('SELECT scope, kind, mode, updated_at FROM approval_policy')) as PolicyRow[]
  }

  /** Bir proje (ya da genel) için etkin kip. Onay açılırken ve ajan okumasında tek kaynak. */
  async effective(projectId: string | null, kind: PolicyKind): Promise<{ mode: PolicyMode; source: 'default' | 'global' | 'project' }> {
    return await effectivePolicyModeAsync(this.db, projectId, kind)
  }

  async list(p: Principal, projectRef?: string): Promise<{ projectId: string | null; items: PolicyView[] }> {
    const projectId = projectRef ? (await mustProjectAsync(asAsync(this.d.repo), Scope.of(p).withArchived(), projectRef, { read: true })).id : null
    const rows = await this.rows()
    const at = (scope: string, kind: PolicyKind): PolicyRow | undefined => rows.find((r) => r.scope === scope && r.kind === kind)
    const items = POLICY_KINDS.map((kind): PolicyView => {
      const g = at(GLOBAL, kind)
      const pr = projectId ? at(projectId, kind) : undefined
      const eff = effectiveMode(kind, { global: g?.mode, ...(pr ? { project: pr.mode } : {}) })
      return { kind, mode: eff.mode, source: eff.source, defaultMode: POLICY_DEFAULT[kind], floor: POLICY_FLOOR[kind], immutable: isImmutable(kind), globalMode: g?.mode ?? null, projectMode: pr?.mode ?? null, updatedAt: (pr ?? g)?.updated_at ?? null }
    })
    return { projectId, items }
  }

  /** Değişiklik: CEO oturumu (passkey isteğe bağlı). `mode: null` proje geçersiz kılmasını kaldırır. */
  async set(ctx: WriteCtx, kindParam: string, input: z.infer<typeof SetApprovalPolicyInput>): Promise<Written<{ projectId: string | null; items: PolicyView[] }>> {
    if (!isPolicyKind(kindParam)) throw notFound()
    const kind: PolicyKind = kindParam
    const principal = ctx.principal
    if (principal.kind !== 'ceo' || !principal.sessionId) throw new AppError(401, 'unauthenticated', 'Unauthenticated', 'A signed-in session is required.')
    // spec-0011 (ADR-0010): ajan proje açma kill switch'i yalnız genel olur; proje kapsamı anlamsızdır (proje henüz yok).
    if (kind === 'agent_project_create' && input.project) throw validation({ path: 'project', code: 'global_only' })
    const project = input.project ? await mustProjectAsync(asAsync(this.d.repo), Scope.of(principal), input.project) : null
    if (input.mode !== null) unwrap(checkPolicyChange(kind, input.mode))
    const scope = project ? project.id : GLOBAL
    const modeKey = input.mode ?? 'inherit'
    const sessionId = principal.sessionId
    const proof = await proveStep({
      require: false,
      assertion: input.assertion,
      nonce: input.nonce,
      verify: (assertion, nonce) => this.d.identity.verifyBound({ sessionId, nonce, subjectType: 'policy', subjectId: `${input.project ?? GLOBAL}:${kind}`, recompute: (n) => policyChallenge({ scope: input.project ?? GLOBAL, kind, mode: modeKey, nonce: n }), assertion }),
    })
    const w = await this.d.uow.writeAsync(ctx, async (tx) => {
      // Yazma koşulu: passkey etkin.
      if (proof.method === 'passkey' && !(await this.d.identity.isKnownCredential(proof.credentialId))) throw new AppError(422, 'assertion_invalid', 'Assertion invalid', 'The passkey assertion could not be verified.')
      const now = this.d.clock.nowIso()
      const prev = modeOf(await this.db.get(MODE_SQL, [scope, kind])) ?? null
      if (input.mode === null) await this.db.run('DELETE FROM approval_policy WHERE scope = ? AND kind = ?', [scope, kind])
      else await this.db.run('INSERT INTO approval_policy (scope, kind, mode, updated_at, updated_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT (scope, kind) DO UPDATE SET mode = excluded.mode, updated_at = excluded.updated_at', [scope, kind, input.mode, now, 'ceo'])
      await tx.audit(
        { action: 'setApprovalPolicy', recordType: 'approval_policy', recordId: `${scope}:${kind}`, ...auditDiff({ mode: prev }, { mode: input.mode }), summary: `Onay politikası: ${kind} ${project ? `(${project.code}) ` : ''}${prev ?? 'varsayılan'} → ${input.mode ?? 'devral'}`, payload: { kind, scope, mode: input.mode, authMethod: proof.method, ...(proof.method === 'passkey' ? { credentialId: proof.credentialId } : {}) } },
        { anchor: true },
      )
      return await this.list(principal, project?.id)
    }, { critical: true, ...(proof.method === 'passkey' ? { cls: 'guvenlik' as const } : {}) })
    return w
  }
}

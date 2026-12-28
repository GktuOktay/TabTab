import type { z } from 'zod'
import type { SetApprovalPolicyInput } from '@tabtab/api-contract'
import { checkPolicyChange, effectiveMode, isImmutable, isPolicyKind, policyChallenge, POLICY_DEFAULT, POLICY_FLOOR, POLICY_KINDS, type Principal, type PolicyKind, type PolicyMode } from '@tabtab/domain'
import { proveStep } from '../core/assertion.js'
import type { CoreDeps } from '../core/deps.js'
import { notFound, unwrap, validation } from '../core/errors.js'
import { Scope } from '../core/scope.js'
import type { AsyncDb } from '../db/async.js'
import type { Written, WriteCtx } from '../core/tx.js'
import { AppError } from '../http/problem.js'
import { auditDiff, mustProject } from '../work/common.js'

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
    d.sign.register('policy', (req) => {
      const [scope, kind] = (req.subjectId ?? '').split(':')
      const m = (req.bind as { policyMode?: string } | undefined)?.policyMode
      if (!scope || !kind || !isPolicyKind(kind) || (scope !== GLOBAL && !this.d.repo.projectIdsByRefs(sys, [scope]).length)) throw notFound()
      if (m !== 'webauthn' && m !== 'session' && m !== 'auto' && m !== 'inherit') throw validation({ path: 'bind.policyMode', code: 'required' })
      return {
        subjectId: req.subjectId,
        bind: { policyMode: m },
        challenge: (nonce, bind) => policyChallenge({ scope, kind, mode: String((bind as { policyMode: string }).policyMode), nonce }),
      }
    })
  }

  private rows(): PolicyRow[] {
    return this.d.db.prepare('SELECT scope, kind, mode, updated_at FROM approval_policy').all() as PolicyRow[]
  }

  /** Bir proje (ya da genel) için etkin kip. Onay açılırken ve ajan okumasında tek kaynak. */
  effective(projectId: string | null, kind: PolicyKind): { mode: PolicyMode; source: 'default' | 'global' | 'project' } {
    return effectivePolicyMode(this.d.db, projectId, kind)
  }

  list(p: Principal, projectRef?: string): { projectId: string | null; items: PolicyView[] } {
    const projectId = projectRef ? mustProject(this.d.repo, Scope.of(p).withArchived(), projectRef, { read: true }).id : null
    const rows = this.rows()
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
    const project = input.project ? mustProject(this.d.repo, Scope.of(principal), input.project) : null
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
    const w = this.d.uow.write(ctx, (tx) => {
      const now = this.d.clock.nowIso()
      const prev = (this.d.db.prepare('SELECT mode FROM approval_policy WHERE scope = ? AND kind = ?').get(scope, kind) as { mode: PolicyMode } | undefined)?.mode ?? null
      if (input.mode === null) this.d.db.prepare('DELETE FROM approval_policy WHERE scope = ? AND kind = ?').run(scope, kind)
      else this.d.db.prepare('INSERT INTO approval_policy (scope, kind, mode, updated_at, updated_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT (scope, kind) DO UPDATE SET mode = excluded.mode, updated_at = excluded.updated_at').run(scope, kind, input.mode, now, 'ceo')
      tx.audit(
        { action: 'setApprovalPolicy', recordType: 'approval_policy', recordId: `${scope}:${kind}`, ...auditDiff({ mode: prev }, { mode: input.mode }), summary: `Onay politikası: ${kind} ${project ? `(${project.code}) ` : ''}${prev ?? 'varsayılan'} → ${input.mode ?? 'devral'}`, payload: { kind, scope, mode: input.mode, authMethod: proof.method, ...(proof.method === 'passkey' ? { credentialId: proof.credentialId } : {}) } },
        { anchor: true },
      )
      return this.list(principal, project?.id)
    })
    return w
  }
}

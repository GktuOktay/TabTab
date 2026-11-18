import { diffJson, type Clock as DomainClock, type IdGen, type Principal, type Visibility } from '@tabtab/domain'
import type { Logger } from 'pino'
import type { AuditService } from '../audit/service.js'
import { forbidden, notFound } from '../core/errors.js'
import type { Uow, WriteCtx } from '../core/tx.js'
import { Scope } from '../core/scope.js'
import type { WorkRepo } from './repo.js'
import type { ProjectRow } from './rows.js'

export interface WorkDeps {
  repo: WorkRepo
  uow: Uow
  clock: DomainClock
  ids: IdGen
  logger: Logger
  audit: AuditService
}

/** Actor etiketi: etkinlik ve alan değerleri için (`ceo` ya da ajan kimliği). */
export const actorLabel = (p: Principal): string => (p.kind === 'ceo' ? 'ceo' : p.kind === 'agent' ? p.agentId : `system:${p.job}`)

/** Oluşturma girdisinde `visibility` yalnız CEO için kabul edilir (§20.7); varsayılan `internal`. */
export function visibilityFor(p: Principal, requested: Visibility | undefined): Visibility {
  if (requested === undefined) return 'internal'
  if (p.kind !== 'ceo') throw forbidden('agent_not_allowed', 'Only the CEO can set visibility.')
  return requested
}

/** Proje çözümü: kapsam dışı ya da yok `404` (ajan için proje dışı kayıt 404, K-1). */
export function mustProject(repo: WorkRepo, scope: Scope, ref: string): ProjectRow {
  const p = repo.projectByRef(scope, ref)
  if (!p) throw notFound()
  return p
}

/** Denetim fark metni: değişen alanların kısa JSON'u (≤ 4 KB, §20.5). */
export function auditDiff(before: Record<string, unknown> | null, after: Record<string, unknown> | null): { before: string | null; after: string | null } {
  return diffJson(before, after)
}

export type { WriteCtx }

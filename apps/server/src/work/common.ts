import { diffJson, type Clock as DomainClock, type IdGen, type Principal, type Visibility } from '@tabtab/domain'
import type { Logger } from 'pino'
import type { AuditService } from '../audit/service.js'
import { forbidden, notFound } from '../core/errors.js'
import type { Uow, WriteCtx } from '../core/tx.js'
import type { Async } from '../db/async.js'
import type { Db } from '../db/connection.js'
import { assertProjectRowWritable, Scope } from '../core/scope.js'
import type { WorkRepo } from './repo.js'
import type { ProjectRow } from './rows.js'

export interface WorkDeps {
  db: Db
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

/**
 * Proje çözümü (spec-0018 K-2). Varsayılan YAZMA anlamıdır: arşivli projede 409 `rule_violation`/`project_archived`
 * (CEO ve belirteç kapsamındaki ajan); kapsam dışı ya da yok `404` (ajan için proje dışı kayıt 404, K-1).
 * - `{ read: true }`: okuma yolu; `scope`'un arşiv kipine uyar (varsayılan gizle: arşivli proje 404; CEO için `scope.withArchived()` ile açılır).
 * - `{ allowArchived: true }`: arşivli projeyi hata vermeden döndürür (yalnız arşivden çıkarma `PATCH` yolu).
 */
export function mustProject(repo: WorkRepo, scope: Scope, ref: string, opts: { read?: boolean; allowArchived?: boolean } = {}): ProjectRow {
  return usableProject(repo.projectByRef(opts.read ? scope : scope.forWriteGuard(), ref), opts)
}

export async function mustProjectAsync(repo: Async<WorkRepo>, scope: Scope, ref: string, opts: { read?: boolean; allowArchived?: boolean } = {}): Promise<ProjectRow> {
  return usableProject(await repo.projectByRef(opts.read ? scope : scope.forWriteGuard(), ref), opts)
}

function usableProject(p: ProjectRow | null, opts: { read?: boolean; allowArchived?: boolean }): ProjectRow {
  if (!p) throw notFound()
  if (!opts.read && !opts.allowArchived) assertProjectRowWritable(p)
  return p
}

/**
 * Yazma koruması (K-2), `uow.write` içinde çağrılır. `target`: proje satırı (`archived_at` bilinir), kaydın `project_id`'si (string) ya da
 * `project_id` taşıyan kayıt satırı; `null` proje-siz kayıt geçer. Arşivliyse 409 `project_archived`. Kapsam kontrolü ÖNCE yapılır (kapsam dışı 404).
 */
export function guardProjectWrite(repo: WorkRepo, target: ProjectRow | { project_id: string | null } | string | null): void {
  if (isProjectRow(target)) return assertProjectRowWritable(target)
  repo.guardProjectWrite(projectIdOf(target))
}

export async function guardProjectWriteAsync(repo: Async<WorkRepo>, target: ProjectRow | { project_id: string | null } | string | null): Promise<void> {
  if (isProjectRow(target)) return assertProjectRowWritable(target)
  await repo.guardProjectWrite(projectIdOf(target))
}

// Kayıt satırlarının kendi `archived_at`'i kaydın arşividir (proje değil): `project_id` varsa HER ZAMAN proje kimliğiyle bakılır.
const isProjectRow = (t: ProjectRow | { project_id: string | null } | string | null): t is ProjectRow => t !== null && typeof t !== 'string' && !('project_id' in t)
const projectIdOf = (t: { project_id: string | null } | string | null): string | null => (t === null || typeof t === 'string' ? t : t.project_id)

/** Denetim fark metni: değişen alanların kısa JSON'u (≤ 4 KB, §20.5). */
export function auditDiff(before: Record<string, unknown> | null, after: Record<string, unknown> | null): { before: string | null; after: string | null } {
  return diffJson(before, after)
}

export type { WriteCtx }

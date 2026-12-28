import type { Principal } from '@tabtab/domain'
import { Scope } from '../core/scope.js'
import type { Async } from '../db/async.js'
import type { WorkRepo } from './repo.js'

/**
 * Okuma yolu için proje süzgeçli kapsam (spec-0018 REQ-4, K-1). `refs` yoksa varsayılan (arşivli gizli). `refs` tek proje adlandırıyorsa
 * ve çağıran CEO ise (müşteri görünümü değil) o proje arşivli olsa da kayıtları gösterilir (`withArchived`); `?project=A,B` (iki ya da
 * daha çok ad) ve ajan/müşteri varsayılan kuralda kalır. `open`: daraltılmamış (yalnız arşiv kipi açılmış) kapsam; proje süzgecini kendisi uygulayan, çok projeli/projesiz kayıtları (örn. haftalık özet) eleyemeyen listeler için. `ids`: kapsamda çözülen proje kimlikleri (`refs` yoksa `undefined`).
 */
export function namedScope(repo: WorkRepo, p: Principal, refs?: readonly string[]): Named {
  const base = Scope.of(p)
  if (!refs) return { scope: base, ids: undefined, open: base }
  const open = opened(base, refs)
  return narrowed(open, repo.projectIdsByRefs(open, refs))
}

export async function namedScopeAsync(repo: Async<WorkRepo>, p: Principal, refs?: readonly string[]): Promise<Named> {
  const base = Scope.of(p)
  if (!refs) return { scope: base, ids: undefined, open: base }
  const open = opened(base, refs)
  return narrowed(open, await repo.projectIdsByRefs(open, refs))
}

type Named = { scope: Scope; ids: string[] | undefined; open: Scope }
const opened = (base: Scope, refs: readonly string[]): Scope => (refs.length === 1 ? base.withArchived() : base)
const narrowed = (open: Scope, ids: string[]): Named => ({ scope: open.narrow(ids), ids, open })

/**
 * İş kuralları: K-2, K-3, K-20..K-26 ve engel kaydı (§20.2). Saf: durum parametre olarak gelir, plan döner.
 */
import { deny, ok, violation, type Deny, type Result } from '../result.js'
import type { Issue, IssueStatus, OpenDependencies, Principal, RelationType, SignatureSourced, Spec } from '../types.js'

/** İmzasız spec varken bu durum gruplarına geçilemez (K-2). Backlog, Engelli ve İptal serbesttir. */
export const START_STATUSES: ReadonlySet<IssueStatus> = new Set(['todo', 'doing', 'review', 'done'])

/** Devralma derinliği sınırı (§20.2). */
export const MAX_PARENT_DEPTH = 8

type SpecLinks = Pick<Spec, 'id' | 'key' | 'status' | 'links'> & SignatureSourced
type IssueLinks = Pick<Issue, 'id' | 'parentId' | 'specRef' | 'refs' | 'links'>

/** Spec bu işe doğrudan bağlı mı: spec.links.to, iş.specRef, iş.links.from ya da spec türünde ref (`implements`). */
export const isDirectlyLinked = (sp: Pick<Spec, 'id' | 'links'>, t: Pick<Issue, 'id' | 'specRef' | 'refs' | 'links'>): boolean =>
  sp.links.to.includes(t.id) || t.links.from.includes(sp.id) || t.specRef?.split(' ')[0] === sp.id || t.refs.some((r) => r.kind === 'spec' && r.id === sp.id)

/** İşin ebeveyn zinciri (kendisi dahil, en çok `depth` adım yukarı; 0 yalnız işin kendisi). Döngüde durur. */
export function ancestorsOf<T extends IssueLinks>(issue: T, issues: ReadonlyArray<IssueLinks>, depth = MAX_PARENT_DEPTH): IssueLinks[] {
  const chain: IssueLinks[] = [issue]
  const seen = new Set([issue.id])
  let cur: IssueLinks | undefined = issue
  while (chain.length <= depth && cur?.parentId) {
    cur = issues.find((x) => x.id === cur?.parentId)
    if (!cur || seen.has(cur.id)) break
    seen.add(cur.id)
    chain.push(cur)
  }
  return chain
}

/** Bağlı spec kümesi: kendi bağları ∪ ebeveyn zincirindekilerin bağları (§20.2 tek kural). */
export function boundSpecs<S extends SpecLinks>(issue: IssueLinks, specs: ReadonlyArray<S>, issues: ReadonlyArray<IssueLinks>, depth?: number): S[] {
  const chain = ancestorsOf(issue, issues, depth)
  return specs.filter((sp) => chain.some((t) => isDirectlyLinked(sp, t as Issue)))
}

/** Spec işi durduruyor mu: imzasızsa; imza kaynağı `git` olan spec yalnız reddedilmişse (spec-0046 REQ-8, REQ-9). */
export const blocksStart = (sp: Pick<Spec, 'status'> & SignatureSourced): boolean => sp.status !== 'signed' && (sp.signatureSource !== 'git' || sp.status === 'rejected')

/** Bağlı ve işi durduran (imzalı olmayan) spec'ler. `signedIds`: bu işlemde imzalanmış sayılacak spec'ler (imza planı için). */
export function unsignedBound<S extends SpecLinks>(issue: IssueLinks, specs: ReadonlyArray<S>, issues: ReadonlyArray<IssueLinks>, signedIds: ReadonlyArray<string> = [], depth?: number): S[] {
  return boundSpecs(issue, specs, issues, depth).filter((sp) => blocksStart(sp) && !signedIds.includes(sp.id))
}

export interface IssueWorld {
  specs: ReadonlyArray<SpecLinks>
  issues: ReadonlyArray<IssueLinks>
}

/**
 * K-2 TEK KURAL: imzasız spec'e bağlı iş, mevcut durumu ne olursa olsun (backlog dahil) `todo|doing|review|done`'a geçemez.
 * `createIssue`, `updateIssue`, `moveIssue`, `bulkUpdate`, `setTaskStatus`, `setIssueParent` hepsi bunu çağırır; ajan için de geçerlidir.
 * Ek (§20.2): `blockedBySpecId` dolu iş, o spec imzasızken `blocked`'tan başka duruma (iptal hariç) elle alınamaz.
 */
export function canStart(issue: Pick<Issue, 'id' | 'key' | 'status' | 'parentId' | 'specRef' | 'refs' | 'links' | 'blockedBySpecId'>, target: IssueStatus | undefined, w: IssueWorld): Result {
  if (!target) return ok()
  if (START_STATUSES.has(target)) {
    const un = unsignedBound(issue, w.specs, w.issues)
    if (un.length) return violation('spec_unsigned', `${issue.key} imzasız spec'e bağlı (${un.map((x) => x.key).join(', ')}); imzadan önce "${target}" durumuna geçemez.`)
  }
  if (issue.status === 'blocked' && target !== 'blocked' && target !== 'canceled' && issue.blockedBySpecId) {
    const sp = w.specs.find((x) => x.id === issue.blockedBySpecId)
    if (sp && blocksStart(sp)) return violation('spec_unsigned', `${issue.key} ${sp.key} imzasız olduğu için engelli; elle açılamaz.`)
  }
  return ok()
}

/**
 * İş-spec bağı güncelleme kuralı: CEO dışındaki aktörün değişikliğinden sonra, imzasız spec'ler işe bağlı kalmalıdır.
 * `subtreeHeight`: işin altındaki en derin alt işin uzaklığı; `h` adım alttaki iş bu zinciri `8 - h` adıma kadar görür.
 */
export function canRebind(principal: Principal, prev: IssueWorld & { issue: IssueLinks & { key: string } }, next: IssueWorld & { issue: IssueLinks }, subtreeHeight: number): Result {
  if (principal.kind === 'ceo') return ok()
  for (let h = 0; h <= subtreeHeight; h++) {
    const depth = MAX_PARENT_DEPTH - h
    const kept = new Set(boundSpecs(next.issue, next.specs, next.issues, depth).map((s) => s.id))
    const lost = unsignedBound(prev.issue, prev.specs, prev.issues, [], depth).filter((s) => !kept.has(s.id))
    if (lost.length) return violation('spec_unsigned', `${prev.issue.key} imzasız spec'e bağlı (${lost.map((x) => x.key).join(', ')}); bu bağı yalnız CEO değiştirebilir.`)
  }
  return ok()
}

/** Başlangıç durumuna alınmak istenen iş için engel kaydı: `{ blockedBySpecId, blockedPrevStatus }` ya da null. */
export function blockRecord(issue: IssueLinks, wanted: IssueStatus, w: IssueWorld): { blockedBySpecId: string; blockedPrevStatus: IssueStatus } | null {
  if (!START_STATUSES.has(wanted)) return null
  const un = unsignedBound(issue, w.specs, w.issues)
  return un.length ? { blockedBySpecId: un[0].id, blockedPrevStatus: wanted } : null
}

export interface CreateIssuePlan {
  status: IssueStatus
  blockedBySpecId: string | null
  blockedPrevStatus: IssueStatus | null
}

/** K-3: imzasız spec'e bağlı iş reddedilmez, `blocked` doğar (önceki durum saklanır). */
export function planCreateIssue(draft: IssueLinks & { key: string }, wanted: IssueStatus, w: IssueWorld): CreateIssuePlan {
  const rec = blockRecord(draft, wanted, w)
  return rec ? { status: 'blocked', blockedBySpecId: rec.blockedBySpecId, blockedPrevStatus: rec.blockedPrevStatus } : { status: wanted, blockedBySpecId: null, blockedPrevStatus: null }
}

/** Durumdan çıkışta engel kaydı temizlenir. */
export const clearedBlock = (to: IssueStatus): { blockedBySpecId: null; blockedPrevStatus: null } | undefined => (to !== 'blocked' ? { blockedBySpecId: null, blockedPrevStatus: null } : undefined)

/* ---------- K-22: ebeveyn ---------- */

export interface ParentPlan {
  /** Spec'li ebeveyne bağlanma ve iş başlangıç durumundaysa `blocked` olur (§20.2). */
  block: { blockedBySpecId: string; blockedPrevStatus: IssueStatus } | null
}

/** Kendisi, döngü ve başka proje reddedilir; ebeveynden spec devralınıyorsa K-2. */
export function planSetParent(issue: Issue, parentId: string | null, w: IssueWorld & { issues: ReadonlyArray<IssueLinks & { projectId?: string }> }): Result<ParentPlan> {
  if (parentId === null) return ok({ block: null })
  if (parentId === issue.id) return deny('validation_failed', 'İş kendi üstü olamaz.', { fields: [{ path: 'parentId', code: 'self' }] })
  const parent = w.issues.find((x) => x.id === parentId) as (IssueLinks & { projectId?: string }) | undefined
  if (!parent) return deny('not_found', 'Üst iş bulunamadı.')
  if (parent.projectId !== undefined && parent.projectId !== issue.projectId) return deny('validation_failed', 'Üst iş başka projeden olamaz.', { fields: [{ path: 'parentId', code: 'other_project' }] })
  for (const a of ancestorsOf(parent, w.issues)) if (a.id === issue.id) return violation('cycle_in_parent', 'Üst iş zinciri döngü oluşturur.')
  // Devralma: bu iş yeni ebeveynle bağlanınca imzasız spec kümesi değişir.
  const probe = { ...issue, parentId }
  const rec = issue.archived ? null : blockRecord(probe, issue.status, { specs: w.specs, issues: w.issues.map((x) => (x.id === issue.id ? probe : x)) })
  return ok({ block: rec && START_STATUSES.has(issue.status) ? rec : null })
}

/* ---------- K-23: ilişki ---------- */

export const INVERSE_RELATION: Readonly<Record<RelationType, RelationType>> = { blocks: 'blocked_by', blocked_by: 'blocks', relates: 'relates', duplicate: 'duplicate' }

/** Tekrar ve kendine ilişki reddedilir; ters tür karşı işe yazılır. */
export function planRelation(a: Pick<Issue, 'id' | 'relations'>, b: Pick<Issue, 'id' | 'relations'> | undefined, type: RelationType): Result<{ inverse: RelationType }> {
  if (!b) return deny('not_found', 'İlişkili iş bulunamadı.')
  if (a.id === b.id) return deny('validation_failed', 'İş kendisiyle ilişkilendirilemez.', { fields: [{ path: 'targetId', code: 'self' }] })
  if (a.relations.some((r) => r.issueId === b.id)) return deny('rule_violation', 'Bu ilişki zaten var.')
  return ok({ inverse: INVERSE_RELATION[type] })
}

/* ---------- spec-0043: bağımlılık kilidi ---------- */

/** Başlamış iş kilide takılmaz (REQ-5). */
export const STARTED_STATUSES: ReadonlySet<IssueStatus> = new Set(['doing', 'review'])
/** Başlamamış işi (`done` dahil) bu durumlardan birine almak başlangıçtır. */
export const START_TARGETS: ReadonlySet<IssueStatus> = new Set(['doing', 'review', 'done'])

/** Açık bağımlılık: `done` olmayan; arşiv durumu sonucu değiştirmez (REQ-6). */
export const isOpenDependency = (status: IssueStatus): boolean => status !== 'done'

const dependencyOpenText = ({ keys, hidden }: OpenDependencies): string => {
  const known = !keys.length ? `Open dependencies not visible to you: ${hidden}.` : `Open: ${keys.join(', ')}.${hidden ? ` Not visible to you: ${hidden}.` : ''}`
  return `The issue cannot be started until its dependencies are done. ${known} Pick other work or ask the CEO.`
}

/** Sahiplenme `target = 'doing'` ile çağırır. `open`: görünen anahtarlar ve görünmeyenlerin sayısı (REQ-11). */
export function checkDependencyLock(principal: Pick<Principal, 'kind'>, current: IssueStatus, target: IssueStatus | undefined, open: OpenDependencies): Result {
  if (principal.kind !== 'agent' || !target || target === current || STARTED_STATUSES.has(current) || !START_TARGETS.has(target)) return ok()
  return open.keys.length || open.hidden ? violation('dependency_open', dependencyOpenText(open)) : ok()
}

const isDependency = (type: RelationType): boolean => type === 'blocks' || type === 'blocked_by'

export const cycleInDependency = (): Deny => violation('cycle_in_dependency', 'This relation would create a dependency cycle. Nothing was changed.')

export interface DependencyPairPlan {
  /** `exists`: aynı yönde zaten var (MCP atlar, REST `planRelation` ile reddeder). `replace`: `replaces` silinip eklenir. */
  action: 'add' | 'exists' | 'replace'
  replaces: RelationType[]
}

/** `a`'ya `blocks`/`blocked_by` eklenirken çiftin bugünkü durumu. Zincir döngüsü burada değil, sunucuda SQL ile aranır. */
export function planDependencyPair(a: Pick<Issue, 'relations'>, bId: string, type: 'blocks' | 'blocked_by'): Result<DependencyPairPlan> {
  const pair = a.relations.filter((r) => r.issueId === bId).map((r) => r.type)
  if (pair.includes(INVERSE_RELATION[type])) return cycleInDependency()
  if (pair.includes(type)) return ok<DependencyPairPlan>({ action: 'exists', replaces: [] })
  return ok<DependencyPairPlan>({ action: pair.length ? 'replace' : 'add', replaces: pair })
}

/** REQ-10: bağımlılık ilişkisi taşıyan çifti ajan kaldıramaz. */
export function canRemoveRelation(principal: Pick<Principal, 'kind'>, a: Pick<Issue, 'relations'>, bId: string): Result {
  if (principal.kind !== 'agent' || !a.relations.some((r) => r.issueId === bId && isDependency(r.type))) return ok()
  return violation('dependency_protected', 'Only the CEO can remove a dependency relation. Nothing was changed.')
}

/** Dolu `verifyCmd`'i yalnız CEO ve işi açan ajan değiştirir ya da temizler. `next`: `undefined` = gönderilmedi, `null` = temizle. */
export function canChangeVerifyCmd(principal: Principal, creatorId: string | null, current: string | null | undefined, next: string | null | undefined): Result {
  // `null`: saklı görev okunamıyor; görevi yalnız CEO değiştirir.
  if (current === null && principal.kind !== 'ceo') return violation('verify_cmd_protected', 'The stored task information of this issue cannot be read. Only the CEO can replace it. Nothing was changed.')
  if (principal.kind !== 'agent' || !current || next === undefined || next === current || principal.agentId === creatorId) return ok()
  return violation('verify_cmd_protected', 'This issue already has a verify command. Only the CEO or the agent that created the issue can change or clear it. Nothing was changed.')
}

/* ---------- modül kümesi (§20.9) ---------- */

/**
 * İşin modül kümesi sıralıdır; ilk öğe birincil `moduleId`. `moduleIds` kümeyi açıkça değiştirir. Yalnız `moduleId`
 * kümeyi silmez: birincili `moduleId` yapar (kümede yoksa ekler, diğerleri kalır); `null` yalnız birincili çıkarır.
 * İkisi birlikteyse küme `moduleIds`'tir; `moduleId` kümede varsa öne alınır, yoksa öne eklenir (birincil hep kümededir).
 * Değişiklik yoksa `null`.
 */
export function planModuleSet(current: readonly string[], ids: readonly string[] | undefined, primary: string | null | undefined): string[] | null {
  if (ids === undefined && primary === undefined) return null
  const base = [...new Set(ids ?? current)]
  if (primary === undefined) return base
  if (primary === null) return ids === undefined ? base.slice(1) : base
  return [primary, ...base.filter((m) => m !== primary)]
}

/* ---------- K-20, K-21 ---------- */

/** K-20: gerçekten değişen alanlar. Boşsa no-op (`changed:false`, denetim yazılmaz). */
export function changedFields<T extends object>(current: T, patch: Partial<T>): Array<keyof T> {
  return (Object.keys(patch) as Array<keyof T>).filter((k) => patch[k] !== undefined && JSON.stringify(current[k]) !== JSON.stringify(patch[k]))
}

export interface BulkResult {
  applied: string[]
  skipped: Array<{ id: string; deny: Extract<Result, { ok: false }> }>
}

/** K-21: kayıt başına sonuç; K-2'ye takılan atlanır, diğerleri uygulanır. */
export function planBulk(issues: ReadonlyArray<Issue>, ids: string[], target: IssueStatus | undefined, w: IssueWorld): BulkResult {
  const out: BulkResult = { applied: [], skipped: [] }
  for (const id of ids) {
    const t = issues.find((x) => x.id === id)
    if (!t) {
      out.skipped.push({ id, deny: deny('not_found', 'İş bulunamadı.') })
      continue
    }
    const r = canStart(t, target, w)
    if (r.ok) out.applied.push(id)
    else out.skipped.push({ id, deny: r })
  }
  return out
}

/* ---------- K-24, K-26 ---------- */

/** K-24: arşivli iş tekrar arşivlenmez; silme yoktur. */
export const canArchive = (t: Pick<Issue, 'archived'>): Result => (t.archived ? deny('rule_violation', 'İş zaten arşivli.') : ok())

/** K-26: etiket adı proje içinde benzersiz (büyük/küçük harf duyarsız). */
export function checkLabelName(labels: ReadonlyArray<{ projectId: string; name: string }>, projectId: string, name: string): Result {
  return labels.some((l) => l.projectId === projectId && l.name.trim().toLowerCase() === name.trim().toLowerCase()) ? deny('rule_violation', `Etiket zaten var: ${name.trim()}.`) : ok()
}

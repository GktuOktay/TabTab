import { IssueTask as IssueTaskSchema, type IssueTaskInput } from '@tabtab/api-contract'
import { stateGroupOf, type IssueStatus, type IssueTask } from '@tabtab/domain'
import type { z } from 'zod'
import type { Scope } from '../core/scope.js'
import type { WorkRepo } from './repo.js'
import type { ActivityRow, CommentRow, IssueRow, LabelRow, LinkRow, PhaseRow, ProjectRow, StateRow, WindowRow } from './rows.js'

// Satır → yanıt eşlemesi (§20.9 C-30): alan adları camelCase, `rowVersion` = `version`, `status` = durum slug'ı.
// İş yanıtı domain adlarıyla (`description`, `assignees`, `labelIds`, `moduleId`, `dueDate`), istek spec adlarıyla
// (`body`, `assignee`, `labels`, `moduleIds`, `due`) gelir; eşleme yalnız burada ve `issues.ts`'dedir.
// Müşteri görünümünde iç kayda referanslar kimliksiz döner (§20.7): görünmeyen spec `'spec_pending'`, üst iş/engel/ilişki `null`/yok.

export function mapProject(p: ProjectRow, links: LinkRow[], scope: Scope) {
  return {
    id: p.id,
    key: p.code,
    title: p.title,
    phaseId: null,
    projectId: p.id,
    visibility: p.visibility,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
    rowVersion: p.version,
    status: p.status,
    short: p.code.slice(0, 2),
    color: p.color,
    logo: p.logo_sha ? `/api/v1/files/${p.logo_sha}` : null,
    client: p.customer_name,
    description: p.description,
    startDate: p.start_date,
    targetDate: p.target_date,
    // Depo yolu iç bilgidir: müşteri görünümünde boş.
    repo: scope.customer ? '' : p.repo,
    agents: [] as string[],
    tags: JSON.parse(p.tags) as string[],
    externalLinks: links.map((l) => ({ label: l.label, url: l.url })),
    activePhaseId: p.active_phase_id ?? '',
    archivedAt: p.archived_at ?? null,
  }
}

export const mapProjectDetail = (p: ProjectRow, links: LinkRow[], scope: Scope) => ({ ...mapProject(p, links, scope), links: links.map((l) => ({ id: l.id, label: l.label, url: l.url })) })

export const mapPhase = (f: PhaseRow) => ({
  id: f.id,
  key: f.key,
  title: f.title,
  phaseId: null,
  projectId: f.project_id,
  visibility: f.visibility,
  createdAt: f.created_at,
  updatedAt: f.updated_at,
  rowVersion: f.version,
  status: f.status,
  progress: f.progress,
  start: f.start,
  end: f.end,
  customerSummary: f.customer_summary,
})

export const mapState = (s: StateRow) => ({ id: s.id, projectId: s.project_id, slug: s.slug, name: s.name, group: stateGroupOf(s.slug), color: s.color, order: s.position, wipLimit: s.wip_limit ?? null })

export const mapLabel = (l: LabelRow) => ({ id: l.id, projectId: l.project_id, name: l.name, color: l.color })

export const mapCycle = (c: WindowRow) => ({ id: c.id, projectId: c.project_id, name: c.title, description: c.description, start: c.start, end: c.end, status: c.status, rowVersion: c.version })

export const mapModule = (c: WindowRow) => ({ id: c.id, projectId: c.project_id, name: c.title, description: c.description, phaseId: c.phase_id, lead: c.lead ?? null, start: c.start, end: c.end, status: c.status, rowVersion: c.version })

/* ---------- iş ---------- */

/** spec-0043: gönderilen alt alan değişir; `null` ve boş dizi temizler. Alan sırası sözleşmedekidir (fark karşılaştırması). */
export function mergeTask(current: IssueTask | undefined, input: z.infer<typeof IssueTaskInput>): IssueTask | undefined {
  const next: Record<string, unknown> = { ...current, ...input }
  const kept = Object.keys(IssueTaskSchema.shape).flatMap((k) => {
    const v = next[k]
    return v === undefined || v === null || (Array.isArray(v) && !v.length) ? [] : [[k, v] as const]
  })
  return kept.length ? (Object.fromEntries(kept) as IssueTask) : undefined
}

/** Bozuk ya da sınır dışı saklı değer boş okunur. */
export function readTask(json: string | null): IssueTask | undefined {
  const data = parseTask(json)
  return data ? mergeTask(undefined, data) : undefined
}

/** Saklı değer var ama okunamıyor. */
export const isUnreadableTask = (json: string | null): boolean => json !== null && !parseTask(json)

function parseTask(json: string | null) {
  if (json === null) return undefined
  try {
    return IssueTaskSchema.safeParse(JSON.parse(json)).data
  } catch {
    return undefined
  }
}

export class IssueMapper {
  constructor(
    private readonly repo: WorkRepo,
    private readonly scope: Scope,
  ) {}

  /** Liste satırları (`IssueSummary`): ağır alanlar yok. */
  async summaries(rows: IssueRow[]) {
    const ctx = await this.context(rows)
    return rows.map((r) => this.base(r, ctx))
  }

  /** Tek iş (`Issue`): açıklama, ilişki, ref, yorum ve etkinlik dahil. */
  async detail(r: IssueRow) {
    const ctx = await this.context([r])
    const relations = (await this.repo.relationsOf(this.scope, r.id)).map((x) => ({ type: x.type, issueId: x.issueId }))
    const specRefs: Array<{ kind: 'spec'; id: string; label: string }> = []
    const refIds = new Set<string>([...(r.spec_ref ? [r.spec_ref] : []), ...(ctx.implementing.get(r.id) ?? [])])
    for (const s of await this.repo.rawSpecs([...refIds])) if (!this.scope.customer || ctx.visibleSpecs.has(s.id)) specRefs.push({ kind: 'spec', id: s.id, label: s.key })
    const comments = (await this.repo.commentsOf(this.scope, 'issue', r.id)).map(mapComment)
    const activity = (await this.repo.activityOf(this.scope, r.id)).map(mapActivity)
    const task = this.scope.customer ? undefined : readTask(r.task_json)
    return { ...this.base(r, ctx), ...(task ? { task } : {}), description: r.body, relations, refs: specRefs, attachments: [] as never[], comments, activity }
  }

  private async context(rows: IssueRow[]) {
    const ids = rows.map((r) => r.id)
    const specIds = [...new Set(rows.flatMap((r) => [r.spec_ref, r.blocked_by_spec_id]).filter((x): x is string => x !== null))]
    const implementing = await this.repo.implementedBy(ids)
    const allSpecIds = [...new Set([...specIds, ...[...implementing.values()].flat()])]
    return {
      open: this.scope.customer ? undefined : await this.repo.openDependencies(this.scope, ids),
      labels: await this.repo.labelIdsOf(ids),
      modules: await this.repo.moduleIdsOf(ids),
      implementing,
      specs: new Map((await this.repo.rawSpecs(allSpecIds)).map((s) => [s.id, s])),
      visibleSpecs: await this.repo.visibleSpecIds(this.scope, allSpecIds),
      commentCounts: await this.repo.commentCounts(this.scope, ids),
      visibleParents: await this.repo.visibleIssueIds(this.scope, rows.map((r) => r.parent_id).filter((x): x is string => x !== null)),
    }
  }

  private base(r: IssueRow, c: Awaited<ReturnType<IssueMapper['context']>>) {
    const cust = this.scope.customer
    const spec = r.spec_ref ? c.specs.get(r.spec_ref) : undefined
    const specRef = r.spec_ref === null ? null : cust && !c.visibleSpecs.has(r.spec_ref) ? 'spec_pending' : (spec?.key ?? null)
    const blockedBy = r.blocked_by_spec_id !== null && (!cust || c.visibleSpecs.has(r.blocked_by_spec_id)) ? r.blocked_by_spec_id : null
    const open = c.open?.get(r.id)
    return {
      ...(open ? { openDependencies: open } : {}),
      id: r.id,
      key: r.key,
      title: r.title,
      phaseId: r.phase_id,
      projectId: r.project_id,
      visibility: r.visibility,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      rowVersion: r.version,
      status: r.status,
      stateId: r.state_id,
      priority: r.priority,
      assignees: r.assignee ? [r.assignee] : [],
      labelIds: c.labels.get(r.id) ?? [],
      cycleId: r.cycle_id,
      moduleId: c.modules.get(r.id)?.[0] ?? null,
      moduleIds: c.modules.get(r.id) ?? [],
      estimate: r.estimate,
      startDate: r.start_date,
      dueDate: r.due,
      parentId: r.parent_id !== null && (!cust || c.visibleParents.has(r.parent_id)) ? r.parent_id : null,
      paused: r.paused === 1,
      archived: r.archived_at !== null,
      sequence: r.sequence,
      workPackageId: null,
      specRef,
      blockedBySpecId: blockedBy,
      blockedPrevStatus: (blockedBy ? r.blocked_prev_status : null) as IssueStatus | null,
      sortKey: r.sort_key,
      commentCount: c.commentCounts.get(r.id) ?? 0,
    }
  }
}

export const mapComment = (c: CommentRow) => ({ id: c.id, author: c.author, text: c.text, at: c.at })

export const mapActivity = (a: ActivityRow) => ({
  id: a.id,
  actor: a.actor,
  kind: a.kind,
  ...(a.field !== null ? { field: a.field } : {}),
  ...(a.from !== null ? { from: a.from } : {}),
  ...(a.to !== null ? { to: a.to } : {}),
  at: a.at,
})

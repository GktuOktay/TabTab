import type { z } from 'zod'
import type { CreatePlanItemInput, CustomerSummary, PlanItem, PlanItemPatch, PlanSet } from '@tabtab/api-contract'
import { findHidden, type Principal } from '@tabtab/domain'
import type { CoreDeps } from '../core/deps.js'
import { asAsync, asyncOf, type Async } from '../db/async.js'
import { notFound, ruleViolation, validation } from '../core/errors.js'
import { Scope } from '../core/scope.js'
import type { Written, WriteCtx } from '../core/tx.js'
import type { DocsService } from '../docs/service.js'
import { AppError } from '../http/problem.js'
import { auditDiff, guardProjectWriteAsync, mustProjectAsync } from '../work/common.js'
import { PlansRepo, type ItemRow, type LinkType } from './repo.js'

// WP-8: müşteri planı / teknik plan. İki ayrı belge türü (`musteri_plani`, `teknik_plan`) projede birer tane; müşteri planı kalemleri
// teknik kayıtlara (faz, ister, iş, belge) bağlanır. Müşteri özeti HER ZAMAN müşteri kapsamıyla derlenir (`Scope.asCustomer`):
// iç kayıt sorguya hiç girmez, dışa aktarma da yalnız bu özetten üretilir.

type Input = z.infer<typeof CreatePlanItemInput>
type Patch = z.infer<typeof PlanItemPatch>
type Item = z.infer<typeof PlanItem>
type Set = z.infer<typeof PlanSet>
type Summary = z.infer<typeof CustomerSummary>

const arr = (s: string): string[] => {
  try {
    const v: unknown = JSON.parse(s)
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function noHidden(path: string, text: string): void {
  const hit = findHidden(text).find((h) => h.kind !== 'html')
  if (hit) throw new AppError(422, 'hidden_characters', 'Hidden characters', 'Hidden or bidirectional control characters are not allowed.', { errors: [{ path, message: hit.kind }] })
}

export const CUSTOMER_PLAN_TEMPLATE = `# Müşteri planı

## Amaç ve kapsam
Bu projede neyi, kimin için teslim edeceğimizi sade bir dille yazın.

## Kapsam dışı
Bu projede yapılmayacaklar.

## Takvim
Aşamalar ve teslim tarihleri.

## Riskler ve bağımlılıklar
Müşterinin bilmesi gerekenler.
`

export const technicalPlanTemplate = (customerKey: string): string => `# Teknik plan

Müşteri planı: [[${customerKey}]]

## Fazlar
Her fazın amacı, çıkış ölçütü ve bağımlılıkları.

## Spec ve görevler
Hangi spec hangi işe bölünür.

## Bağımlılıklar ve riskler
Teknik bağımlılıklar, sıralama, açık sorular.
`

interface PhaseR { id: string; key: string; title: string; status: 'planned' | 'active' | 'done'; start: string; end: string; progress: number; customer_summary: string }
interface ReqR { id: string; key: string; title: string; status: 'new' | 'planned' | 'in_progress' | 'delivered' | 'rejected'; acceptance: string }
interface DelR { id: string; key: string; title: string; status: 'planned' | 'in_review' | 'delivered' | 'failed'; release_version: string; release_notes: string }
interface DecR { id: string; key: string; title: string; status: 'proposed' | 'accepted' | 'superseded'; context: string; chosen_option_id: string | null }
interface RiskR { id: string; key: string; title: string; status: 'open' | 'mitigating' | 'accepted' | 'closed'; probability: number; impact: number; mitigation: string }
interface GoalR { id: string; purpose: string; objectives: string; success_criteria: string }

export class PlansService {
  readonly repo: Async<PlansRepo>

  constructor(
    private readonly d: CoreDeps,
    private readonly docs: DocsService,
  ) {
    this.repo = asAsync(new PlansRepo(d.db))
  }

  /* ===================== okuma ===================== */

  private async links(scope: Scope, projectId: string, itemIds: string[]): Promise<Map<string, Item['links']>> {
    const out = new Map<string, Item['links']>()
    for (const l of await this.repo.linksOf(itemIds)) {
      const t = await this.repo.target(scope, l.target_type, l.target_id, projectId)
      if (!t) continue
      const cur = out.get(l.item_id) ?? []
      cur.push({ type: l.target_type, id: t.id, key: t.key, title: t.title, customerVisible: t.visibility === 'customer' })
      out.set(l.item_id, cur)
    }
    return out
  }

  private itemView(r: ItemRow, links: Map<string, Item['links']>): Item {
    return { id: r.id, projectId: r.project_id, position: r.position, title: r.title, detail: r.detail, links: links.get(r.id) ?? [], createdAt: r.created_at, updatedAt: r.updated_at, rowVersion: r.version }
  }

  /** Plan belgeleri ve kalemler. Müşteri görünümünde teknik plan görünmez; bağlar yalnız müşteriye açık hedefleri gösterir. */
  get(p: Principal, ref: string): Promise<Set> {
    return asyncOf(this.d.db).readTx(() => this.read(p, ref))
  }

  private async read(p: Principal, ref: string): Promise<Set> {
    // Okuma: arşivli proje yalnız CEO'ya, adlandırılarak açılır (REQ-4); ajan/müşteri 404.
    const scope = Scope.of(p).withArchived()
    const project = await mustProjectAsync(asAsync(this.d.repo), scope, ref, { read: true })
    const rows = await this.repo.items(project.id)
    const links = await this.links(scope, project.id, rows.map((r) => r.id))
    const cust = await this.repo.planDocument(scope, project.id, 'musteri_plani')
    const tech = scope.customer ? null : await this.repo.planDocument(scope, project.id, 'teknik_plan')
    return { projectId: project.id, customerDocId: cust?.id ?? null, technicalDocId: tech?.id ?? null, customerDocKey: cust?.key ?? null, technicalDocKey: tech?.key ?? null, items: rows.map((r) => this.itemView(r, links)) }
  }

  /** Müşteri özeti: çağıran kim olursa olsun müşteri kapsamıyla (yalnız müşteriye açık kayıtlar). */
  customerSummary(p: Principal, ref: string): Promise<Summary> {
    return asyncOf(this.d.db).readTx(() => this.readSummary(p, ref))
  }

  private async readSummary(p: Principal, ref: string): Promise<Summary> {
    const caller = Scope.of(p).withArchived()
    // Arşivli proje: ajan ve müşteri görünümü 404 (mustProject); CEO kimlikle açar ve müşteri biçiminde özet alır (REQ-4).
    await mustProjectAsync(asAsync(this.d.repo), caller, ref, { read: true })
    // Açık yol: CEO için müşteri biçimli ama arşivliyi de gösteren kapsam; ajan/müşteri görünümünde `asCustomer()` ile aynı (404).
    const cs = caller.asCustomerPreviewOfArchived()
    const project = await asAsync(this.d.repo).projectByRef(cs, ref)
    if (!project) throw ruleViolation('wrong_stage', 'The project is not visible to customers.')
    const today = this.d.clock.nowIso().slice(0, 10)
    const pid = project.id

    const goal = (await this.repo.rows('goal', cs, pid, 't.created_at') as GoalR[])[0]
    const phases = (await this.repo.rows('phase', cs, pid, 't.start, t.id') as PhaseR[])
    const reqs = (await this.repo.rows('requirement', cs, pid, 't.created_at, t.id') as ReqR[]).filter((r) => r.status !== 'rejected')
    const dels = (await this.repo.rows('delivery', cs, pid, 't.created_at, t.id') as DelR[]).filter((r) => r.status !== 'failed')
    const decs = (await this.repo.rows('decision', cs, pid, 't.created_at, t.id') as DecR[]).filter((r) => r.status === 'accepted')
    const risks = (await this.repo.rows('risk', cs, pid, 't.created_at, t.id') as RiskR[]).filter((r) => r.status !== 'closed')
    const items = await this.repo.items(pid)
    const links = await this.links(cs, pid, items.map((i) => i.id))
    const doc = await this.repo.planDocument(cs, pid, 'musteri_plani')

    return {
      projectId: pid,
      projectCode: project.code,
      projectTitle: project.title,
      customerName: project.customer_name,
      generatedAt: this.d.clock.nowIso(),
      goal: goal ? { purpose: goal.purpose, objectives: arr(goal.objectives), successCriteria: arr(goal.success_criteria) } : null,
      items: items.map((i) => ({ id: i.id, title: i.title, detail: i.detail, links: (links.get(i.id) ?? []).map((l) => ({ type: l.type, key: l.key, title: l.title })) })),
      phases: phases.map((f) => ({ key: f.key, title: f.title, status: f.status, start: f.start, end: f.end, progress: f.progress, summary: f.customer_summary, late: f.status !== 'done' && f.end < today })),
      requirements: reqs.map((r) => ({ key: r.key, title: r.title, status: r.status as 'new' | 'planned' | 'in_progress' | 'delivered', acceptance: arr(r.acceptance) })),
      deliveries: dels.map((r) => ({ key: r.key, title: r.title, status: r.status as 'planned' | 'in_review' | 'delivered', version: r.release_version, releaseNotes: r.release_notes })),
      decisions: await Promise.all(decs.map(async (r) => ({ key: r.key, title: r.title, chosen: await this.repo.optionLabel(r.id, r.chosen_option_id), why: r.context }))),
      risks: risks.map((r) => ({ key: r.key, title: r.title, level: r.probability * r.impact >= 15 ? ('high' as const) : r.probability * r.impact >= 6 ? ('medium' as const) : ('low' as const), mitigation: r.mitigation })),
      planBody: doc ? await this.repo.documentBody(doc.id, doc.current_version) : null,
    }
  }

  /* ===================== yazma ===================== */

  /** İki plan belgesini açar (yoksa); varsa dokunmaz. Müşteri planı müşteriye açık, teknik plan internal ve ona [[bağ]] verir. */
  async ensure(ctx: WriteCtx, ref: string): Promise<Set> {
    const scope = Scope.of(ctx.principal)
    // Tek işlem: eşzamanlı iki çağrı "yoksa aç" denetiminin arasına giremez.
    const { value: projectId } = await this.d.uow.writeAsync(ctx, async () => {
    const project = await mustProjectAsync(asAsync(this.d.repo), scope, ref)
    const base = { projectId: project.id, status: 'draft' as const, book: 'Planlar', parentId: null, format: 'markdown' as const }
    let cust = await asAsync(this.docs.docs).planDocument(project.id, 'musteri_plani')
    if (!cust) cust = (await asAsync(this.docs).createDocument(ctx, { ...base, title: `${project.title} · Müşteri planı`, body: CUSTOMER_PLAN_TEMPLATE, kind: 'musteri_plani', visibility: 'customer' })).value.row
    if (!(await asAsync(this.docs.docs).planDocument(project.id, 'teknik_plan'))) await asAsync(this.docs).createDocument(ctx, { ...base, title: `${project.title} · Teknik plan`, body: technicalPlanTemplate(cust.key), kind: 'teknik_plan', visibility: 'internal' })
      return project.id
    })
    return this.get(ctx.principal, projectId)
  }

  private async checkLinks(scope: Scope, projectId: string, links: ReadonlyArray<{ type: LinkType; id: string }>): Promise<void> {
    for (const [i, l] of links.entries()) {
      if (!(await this.repo.target(scope, l.type, l.id, projectId))) throw validation({ path: `links.${i}`, code: 'not_found' })
    }
  }

  async createItem(ctx: WriteCtx, ref: string, input: Input): Promise<Written<Item>> {
    const scope = Scope.of(ctx.principal)
    noHidden('title', input.title)
    noHidden('detail', input.detail)
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const project = await mustProjectAsync(asAsync(this.d.repo), scope, ref)
      await this.checkLinks(scope, project.id, input.links)
      const now = this.d.clock.nowIso()
      const row: ItemRow = { id: this.d.ids.next('pi'), project_id: project.id, position: await this.repo.nextPosition(project.id), title: input.title, detail: input.detail, created_at: now, updated_at: now, version: 1, created_by: 'ceo' }
      await this.repo.insertItem(row)
      await this.repo.replaceLinks(row.id, input.links)
      await tx.audit({ action: 'createPlanItem', recordType: 'plan_item', recordId: row.id, ...auditDiff(null, { projectId: project.id, position: row.position, links: input.links.length }), summary: `Müşteri planı kalemi eklendi (${project.code})` })
      return this.itemView(row, await this.links(scope, project.id, [row.id]))
    })
  }

  async patchItem(ctx: WriteCtx, id: string, patch: Patch): Promise<Written<Item>> {
    const scope = Scope.of(ctx.principal)
    if (patch.title !== undefined) noHidden('title', patch.title)
    if (patch.detail !== undefined) noHidden('detail', patch.detail)
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await this.repo.item(id)
      if (!cur || !(await asAsync(this.d.repo).projectByRef(scope.forWriteGuard(), cur.project_id))) throw notFound()
      await guardProjectWriteAsync(asAsync(this.d.repo), cur)
      if (patch.links) await this.checkLinks(scope, cur.project_id, patch.links)
      await this.repo.updateItem(id, { title: patch.title, detail: patch.detail, position: patch.position }, this.d.clock.nowIso(), cur.version)
      if (patch.links) await this.repo.replaceLinks(id, patch.links)
      const row = (await this.repo.item(id))!
      await tx.audit({ action: 'updatePlanItem', recordType: 'plan_item', recordId: id, ...auditDiff({ position: cur.position, version: cur.version }, { position: row.position, version: row.version, ...(patch.links ? { links: patch.links.length } : {}) }), summary: 'Müşteri planı kalemi güncellendi' })
      return this.itemView(row, await this.links(scope, cur.project_id, [id]))
    })
  }

  deleteItem(ctx: WriteCtx, id: string): Promise<Written<null>> {
    return this.d.uow.writeAsync(ctx, async (tx) => {
      const cur = await this.repo.item(id)
      if (!cur || !(await asAsync(this.d.repo).projectByRef(Scope.of(ctx.principal).forWriteGuard(), cur.project_id))) throw notFound()
      await guardProjectWriteAsync(asAsync(this.d.repo), cur)
      await this.repo.deleteItem(id)
      await tx.audit({ action: 'deletePlanItem', recordType: 'plan_item', recordId: id, ...auditDiff({ projectId: cur.project_id, position: cur.position }, null), summary: 'Müşteri planı kalemi silindi' })
      return null
    })
  }
}

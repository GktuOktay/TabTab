import { DeliveryPage, DeliveryView, GoalPage, Phase as PhaseSchema, PhasePage, Report as ReportSchema, ReportPage, RequirementPage, RiskPage, WorkPackage as WorkPackageSchema, WorkPackagePage, type z } from '@tabtab/api-contract'
import type { Delivery, Goal, Phase, Report, Requirement, Risk, WorkPackage } from '@tabtab/domain'
import type { HttpClient } from './http-client'
import { fetchAll, fetchPage } from './http-modules'
import { succeed, type PlanRecordKey, type PlanningRepo } from './types'

// WP-3 HttpRepo modülü: planlama kayıtları. Yanıtlar api-contract şemasıyla doğrulanır; `rowVersion` ETag önbelleğindedir,
// `links` sözleşmede yoktur: kimlik alanlarından türetilir (neden zinciri, §20.9).

const enc = encodeURIComponent
type C<T extends z.ZodType> = z.infer<T>
type Item<T extends z.ZodType<{ items: unknown[] }>> = C<T>['items'][number]
function strip<T extends { rowVersion: number }>(r: T): Omit<T, 'rowVersion'> {
  const { rowVersion: _rv, ...rest } = r
  void _rv
  return rest
}
const links = (from: Array<string | null>, to: Array<string | null> = []) => ({ from: from.filter((x): x is string => x !== null), to: to.filter((x): x is string => x !== null) })

export const toPhase = (p: C<typeof PhaseSchema>): Phase => ({ ...strip(p), links: links([]) })
export const toWorkPackage = (w: C<typeof WorkPackageSchema>): WorkPackage => {
  const { description: _d, ...rest } = strip(w)
  void _d
  return { ...rest, links: links([]) }
}
const toGoal = (g: Item<typeof GoalPage>): Goal => ({ ...strip(g), links: links([]) })
const toRequirement = (r: Item<typeof RequirementPage>): Requirement => ({ ...strip(r), links: links([r.goalId], [r.deliveryId]) })
const toRisk = (r: Item<typeof RiskPage>): Risk => ({ ...strip(r), links: links([]) })
export const toDelivery = (d: C<typeof DeliveryView>): Delivery => {
  const { issueIds, ...rest } = strip(d)
  return { ...rest, links: links(issueIds) }
}
const toReport = (r: C<typeof ReportSchema>): Report => ({ ...strip(r), links: links([]) })

export function makePlanning(c: HttpClient): PlanningRepo {
  const lists = {
    phases: () => fetchAll(c, '/phases', PhasePage, toPhase),
    workPackages: () => fetchAll(c, '/work-packages', WorkPackagePage, toWorkPackage),
    goals: () => fetchAll(c, '/goals', GoalPage, toGoal),
    requirements: () => fetchAll(c, '/requirements', RequirementPage, toRequirement),
    risks: () => fetchAll(c, '/risks', RiskPage, toRisk),
    deliveries: () => fetchAll(c, '/deliveries', DeliveryPage, toDelivery),
    reports: () => fetchAll(c, '/reports', ReportPage, toReport),
  } satisfies Record<PlanRecordKey, () => Promise<unknown>>
  const paths = { phases: '/phases', workPackages: '/work-packages', goals: '/goals', requirements: '/requirements', risks: '/risks', deliveries: '/deliveries', reports: '/reports' } as const
  const pageSchemas = { phases: PhasePage, workPackages: WorkPackagePage, goals: GoalPage, requirements: RequirementPage, risks: RiskPage, deliveries: DeliveryPage, reports: ReportPage } as const
  const mappers = { phases: toPhase, workPackages: toWorkPackage, goals: toGoal, requirements: toRequirement, risks: toRisk, deliveries: toDelivery, reports: toReport } as const
  return {
    list: (key) => lists[key]() as never,
    page: (key, params, cursor, limit) => fetchPage(c, paths[key], pageSchemas[key] as never, mappers[key] as never, params as Record<string, string>, cursor, limit) as never,
    async markReportRead(id) {
      const r = await c.request('POST', `/reports/${enc(id)}:mark-read`, { schema: ReportSchema, ifMatch: true, resource: `/reports/${enc(id)}` })
      return r.ok ? succeed(toReport(r.data)) : r
    },
    async linkDelivery(id, issueIds) {
      const r = await c.request('PATCH', `/deliveries/${enc(id)}`, { body: { issueIds }, schema: DeliveryView, ifMatch: true, resource: `/deliveries/${enc(id)}` })
      return r.ok ? succeed(toDelivery(r.data)) : r
    },
    async setWorkPackagePaused(id, paused) {
      const r = await c.request('PATCH', `/work-packages/${enc(id)}`, { body: { paused }, schema: WorkPackageSchema, ifMatch: true, resource: `/work-packages/${enc(id)}` })
      return r.ok ? succeed(toWorkPackage(r.data)) : r
    },
  }
}

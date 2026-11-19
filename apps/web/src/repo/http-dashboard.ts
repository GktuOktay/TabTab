import { DashboardSummary } from '@tabtab/api-contract'
import type { HttpClient } from './http-client'
import { toApproval, toExpectation, toNotification, toQuestion } from './http-map'
import { toDelivery } from './http-planning'
import { succeed, type DashboardRepo } from './types'

// Pano özeti: tek istek. Yanıt api-contract şemasıyla doğrulanır; kayıtlar listelerle aynı eşleyicilerden geçer.
export function makeDashboard(c: HttpClient): DashboardRepo {
  return {
    async summary(projects) {
      const q = projects && projects.length ? `?project=${encodeURIComponent(projects.join(','))}` : ''
      const r = await c.request('GET', `/dashboard/summary${q}`, { schema: DashboardSummary })
      if (!r.ok) return r
      const d = r.data
      return succeed({
        counts: d.counts,
        questions: d.questions.map(toQuestion),
        approvals: d.approvals.map(toApproval),
        expectations: d.expectations.map(toExpectation),
        notifications: d.notifications.map(toNotification),
        delivered: d.delivered.map(toDelivery),
        projects: d.projects,
      })
    },
  }
}

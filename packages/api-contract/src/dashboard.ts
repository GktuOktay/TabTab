import { z, Ulid } from './common.js'
import { ProjectFilter } from './pagination.js'
import { Approval, Expectation, AppNotification } from './approvals.js'
import { Question } from './questions.js'
import { DeliveryView } from './planning.js'

// Pano özeti (`GET /dashboard/summary`): Pano'nun ilk yüklemesi tek istek. Sayılar SQL COUNT ile (tüm kayıtlar istemciye çekilmez);
// karar kuyruğu her tür için EN ESKİ `QUEUE_LIMIT` açık kayıt (kuyruk eskiden yeniye sıralanır); proje satırı istatistikleri proje başına.

/** Her kuyruk türünden dönen en çok kayıt (sayılar toplamı ayrıca `counts`'ta). */
export const DASHBOARD_QUEUE_LIMIT = 50

export const DashboardSummaryQuery = z.strictObject({ project: ProjectFilter.optional() }).openapi('DashboardSummaryQuery')

export const DashboardCounts = z
  .strictObject({
    openQuestions: z.number().int().min(0),
    pendingApprovals: z.number().int().min(0),
    openExpectations: z.number().int().min(0),
    unreadNotifications: z.number().int().min(0),
    overdue: z.number().int().min(0),
    blocked: z.number().int().min(0),
  })
  .openapi('DashboardCounts')

export const DashboardProjectStat = z
  .strictObject({
    projectId: Ulid,
    phaseTitle: z.string().nullable(),
    cycle: z.strictObject({ name: z.string(), done: z.number().int().min(0), total: z.number().int().min(0) }).nullable(),
    questions: z.number().int().min(0),
    signatures: z.number().int().min(0),
    approvals: z.number().int().min(0),
    overdue: z.number().int().min(0),
    blocked: z.number().int().min(0),
  })
  .openapi('DashboardProjectStat')

export const DashboardSummary = z
  .strictObject({
    counts: DashboardCounts,
    questions: z.array(Question),
    approvals: z.array(Approval),
    expectations: z.array(Expectation),
    notifications: z.array(AppNotification),
    delivered: z.array(DeliveryView),
    projects: z.array(DashboardProjectStat),
  })
  .openapi('DashboardSummary')

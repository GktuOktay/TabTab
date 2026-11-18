import { KIND_LABEL, type AppNotification, type Approval, type Expectation, type Question } from '@tabtab/domain'

export type QueueKind = 'soru' | 'onay' | 'beklenen'

export interface QueueItem {
  id: string
  kind: QueueKind
  key: string
  title: string
  projectId: string
  createdAt: string
  /** Aciliyet: 2 acil (geri alınamaz onay, imza, takılan iş, acil bildirimli soru), 1 normal. */
  urgency: 1 | 2
  to: string
  meta: string
  question?: Question
  approval?: Approval
  expectation?: Expectation
}

export const QUEUE_KIND_LABEL: Record<QueueKind, string> = { soru: 'Soru', onay: 'Onay', beklenen: 'Beklenen' }

/** Soru + onay + beklenenleri tek listeye birleştirir: önce acil, sonra en eski (en çok bekleyen) üstte. */
export function buildQueue(input: { questions: Question[]; approvals: Approval[]; expectations: Expectation[]; notifications: AppNotification[] }): QueueItem[] {
  const urgentRec = new Set(input.notifications.filter((n) => n.urgent && n.recordId).map((n) => n.recordId as string))
  const out: QueueItem[] = []
  for (const q of input.questions) {
    out.push({ id: q.id, kind: 'soru', key: q.key, title: q.title, projectId: q.projectId, createdAt: q.createdAt, urgency: urgentRec.has(q.id) ? 2 : 1, to: `/sorular/${q.id}?p=${q.projectId}`, meta: q.kind && q.kind !== 'single' ? `${q.askedBy} · ${KIND_LABEL[q.kind]}` : q.askedBy, question: q })
  }
  for (const a of input.approvals) {
    const sign = a.type === 'imza' && !!a.specId
    out.push({ id: a.id, kind: 'onay', key: a.key, title: a.title, projectId: a.projectId, createdAt: a.createdAt, urgency: sign || !a.reversible || urgentRec.has(a.id) ? 2 : 1, to: sign ? `/specler/${a.specId}?p=${a.projectId}` : `/onaylar?p=${a.projectId}`, meta: `${a.type} · ${a.reversible ? 'geri alınabilir' : 'geri alınamaz'}`, approval: a })
  }
  for (const e of input.expectations) {
    out.push({ id: e.id, kind: 'beklenen', key: e.key, title: e.title, projectId: e.projectId, createdAt: e.createdAt, urgency: e.kind === 'takildi' || e.kind === 'engel' || e.kind === 'ci' ? 2 : 1, to: e.to, meta: e.hint, expectation: e })
  }
  return out.sort((a, b) => b.urgency - a.urgency || a.createdAt.localeCompare(b.createdAt))
}

import type { LozengeTone } from '../../ui'
import type { Decision, Question, Requirement } from '@tabtab/domain'

export const QUESTION_STATUS: Record<Question['status'], { label: string; tone: LozengeTone }> = {
  open: { label: 'Cevap bekliyor', tone: 'q' },
  clarification_requested: { label: 'Netleştirme bekliyor', tone: 'warn' },
  answered: { label: 'Cevaplandı', tone: 'prog' },
  decided: { label: 'Karar', tone: 'done' },
  withdrawn: { label: 'Geri çekildi', tone: 'def' },
}

export const DECISION_STATUS: Record<Decision['status'], { label: string; tone: LozengeTone }> = {
  proposed: { label: 'Önerildi', tone: 'warn' },
  accepted: { label: 'Kabul edildi', tone: 'done' },
  superseded: { label: 'Yerini aldı', tone: 'def' },
}

export const DECISION_KIND: Record<Decision['kind'], string> = {
  adr: 'ADR',
  karar: 'Karar',
}

export const REQUIREMENT_STATUS: Record<Requirement['status'], { label: string; tone: LozengeTone }> = {
  new: { label: 'Önerildi', tone: 'def' },
  planned: { label: 'Onaylandı', tone: 'q' },
  in_progress: { label: 'Yapılıyor', tone: 'prog' },
  delivered: { label: 'Teslim edildi', tone: 'done' },
  rejected: { label: 'Reddedildi', tone: 'err' },
}

/** Müşteri görünümünde ajan rol adı yerine bu etiket gösterilir. */
export const TEAM_LABEL = 'Ekip'

export { keyNumber } from '../../mocks/format'

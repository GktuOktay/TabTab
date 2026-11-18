import type { BaseRecord, Visibility } from '@tabtab/domain'

const BOOT = Date.now()
const MIN = 60_000

/** `minutes` dakika önce (mock saatinin "şimdi"si uygulama açıldığı andır). */
export function ago(minutes: number): string {
  return new Date(BOOT - minutes * MIN).toISOString()
}
/** `days` gün sonrası/öncesi, YYYY-MM-DD. */
export function day(days: number): string {
  return new Date(BOOT + days * 86_400_000).toISOString().slice(0, 10)
}

export interface BaseInit {
  id: string
  key: string
  title: string
  projectId: string
  phaseId?: string | null
  visibility?: Visibility
  from?: string[]
  to?: string[]
  created?: number
  updated?: number
}

/** Ortak tabanı kurar; `status` her tür için ayrıca verilir. */
export function base(i: BaseInit): Omit<BaseRecord, 'status'> {
  return {
    id: i.id,
    key: i.key,
    title: i.title,
    projectId: i.projectId,
    phaseId: i.phaseId ?? null,
    visibility: i.visibility ?? 'internal',
    links: { from: i.from ?? [], to: i.to ?? [] },
    createdAt: ago(i.created ?? 60 * 24 * 3),
    updatedAt: ago(i.updated ?? i.created ?? 60 * 24),
  }
}

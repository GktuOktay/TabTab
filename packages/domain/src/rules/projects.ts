/**
 * Proje kuralları (K-27, §20.3): kod biçimi ve benzersizliği, oluşturmada üretilen yedi durum, varsayılan etiketler,
 * ilk faz ve sayaçlar (`scaffoldMissing`). Saf: veritabanı yazımı serviste.
 */
import { deny, ok, type FieldIssue, type Result } from '../result.js'
import type { IssueStatus, StateGroup } from '../types.js'

/** Proje kodu: 2..5 büyük harf (§20.3). */
export const PROJECT_CODE_RE = /^[A-Z]{2,5}$/

const DATE = /^\d{4}-\d{2}-\d{2}$/

/**
 * K-27: kod biçimi (422) ve benzersizliği (409). `taken` mevcut kodlar ile `project_key_alias` eski kodlarıdır
 * (eski kod başka projeye verilemez: eski anahtar çözümü karışmasın).
 */
export function checkProjectCode(code: string, taken: ReadonlyArray<string>): Result {
  if (!PROJECT_CODE_RE.test(code)) return deny('validation_failed', 'Proje kodu 2-5 büyük harften oluşmalı.', { fields: [{ path: 'code', code: 'pattern' }] })
  if (taken.includes(code)) return deny('rule_violation', `Proje kodu zaten kullanımda: ${code}.`, { fields: [{ path: 'code', code: 'taken' }] })
  return ok()
}

/** K-13 + K-27: kod, başlık, tarih aralığı; ilk reddi döner. */
export function checkCreateProject(input: { code: string; title: string; startDate: string; targetDate: string }, taken: ReadonlyArray<string>): Result {
  const fields: FieldIssue[] = []
  if (!input.title.trim()) fields.push({ path: 'title', code: 'required' })
  if (!DATE.test(input.startDate)) fields.push({ path: 'startDate', code: 'bad_date' })
  if (!DATE.test(input.targetDate)) fields.push({ path: 'targetDate', code: 'bad_date' })
  else if (DATE.test(input.startDate) && input.targetDate < input.startDate) fields.push({ path: 'targetDate', code: 'range' })
  if (fields.length) return deny('validation_failed', 'Proje bilgileri geçersiz.', { fields })
  return checkProjectCode(input.code, taken)
}

export interface StateDef {
  slug: IssueStatus
  name: string
  group: StateGroup
  color: string
}

/** Yedi durum, sırasıyla (`position` = dizin). */
export const DEFAULT_STATES: ReadonlyArray<StateDef> = [
  { slug: 'backlog', name: 'Backlog', group: 'backlog', color: '#94a3b8' },
  { slug: 'blocked', name: 'Spec/imza bekliyor', group: 'unstarted', color: '#f59e0b' },
  { slug: 'todo', name: 'Yapılacak', group: 'unstarted', color: '#3b82f6' },
  { slug: 'doing', name: 'Devam ediyor', group: 'started', color: '#8b5cf6' },
  { slug: 'review', name: 'İncelemede', group: 'started', color: '#06b6d4' },
  { slug: 'done', name: 'Tamam', group: 'completed', color: '#22c55e' },
  { slug: 'canceled', name: 'İptal', group: 'canceled', color: '#ef4444' },
]

export const stateGroupOf = (slug: IssueStatus): StateGroup => DEFAULT_STATES.find((s) => s.slug === slug)!.group

export const DEFAULT_LABELS: ReadonlyArray<{ name: string; color: string }> = [
  { name: 'bug', color: '#ef4444' },
  { name: 'feature', color: '#3b82f6' },
  { name: 'improvement', color: '#8b5cf6' },
  { name: 'docs', color: '#06b6d4' },
  { name: 'security', color: '#f59e0b' },
]

/** Proje sayaçları (§6.1, §20.3): anahtar üreten türler ve faz/cycle/modül anahtarları. */
export const PROJECT_COUNTER_KINDS = ['issue', 'question', 'decision', 'expectation', 'approval', 'phase', 'cycle', 'module'] as const
export type ProjectCounterKind = (typeof PROJECT_COUNTER_KINDS)[number]

export interface ScaffoldPlan {
  states: ReadonlyArray<StateDef & { position: number }>
  labels: typeof DEFAULT_LABELS
  phase: { title: string; status: 'active'; start: string; end: string; progress: 0 }
  counters: ReadonlyArray<ProjectCounterKind>
}

/** K-27: oluşturmada üretilenler. İlk faz proje aralığını kapsar ve etkin faz olur. */
export function planScaffold(input: { startDate: string; targetDate: string }): ScaffoldPlan {
  return {
    states: DEFAULT_STATES.map((s, i) => ({ ...s, position: i })),
    labels: DEFAULT_LABELS,
    phase: { title: 'Faz 1', status: 'active', start: input.startDate, end: input.targetDate, progress: 0 },
    counters: PROJECT_COUNTER_KINDS,
  }
}

/** Anahtar biçimleri (§20.3). `n` sayaç değeridir. */
export const keyFor = {
  issue: (code: string, n: number): string => `${code}-${n}`,
  question: (code: string, n: number): string => `${code}-S${n}`,
  decision: (code: string, n: number): string => `${code}-D${n}`,
  expectation: (code: string, n: number): string => `${code}-B${n}`,
  approval: (code: string, n: number): string => `${code}-ONY${n}`,
  phase: (code: string, n: number): string => `${code}-F${n}`,
  cycle: (code: string, n: number): string => `${code}-C${n}`,
  module: (code: string, n: number): string => `${code}-M${n}`,
  workPackage: (code: string, n: number): string => `${code}-W${n}`,
  goal: (code: string, n: number): string => `${code}-G${n}`,
  requirement: (code: string, n: number): string => `${code}-R${n}`,
  risk: (code: string, n: number): string => `${code}-RK${n}`,
  delivery: (code: string, n: number): string => `${code}-TS${n}`,
  report: (code: string, n: number): string => `${code}-RP${n}`,
  spec: (n: number): string => `spec-${String(n).padStart(4, '0')}`,
} as const

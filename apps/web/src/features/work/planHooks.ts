import { useQuery } from '@tanstack/react-query'
import { unwrap } from '../../data/records'
import { repo } from '../../repo'

// WP-8 http modu kancaları: plan belgeleri + kalemler (`set`) ve müşteri özeti (`summary`). Anahtarlar `['plans', …]` altındadır;
// sunucu olayı `record.changed {plan_item|document|phase|…}` hepsini geçersiz kılar (data/live.ts).

export const planKeys = {
  all: ['plans'] as const,
  set: (projectId: string) => ['plans', 'set', projectId] as const,
  summary: (projectId: string) => ['plans', 'summary', projectId] as const,
}

export const usePlanSet = (projectId: string | undefined) =>
  useQuery({ queryKey: planKeys.set(projectId ?? ''), enabled: Boolean(projectId), queryFn: () => unwrap(repo.plans.set(projectId!)) })

export const useCustomerSummary = (projectId: string | undefined) =>
  useQuery({ queryKey: planKeys.summary(projectId ?? ''), enabled: Boolean(projectId), retry: false, queryFn: () => unwrap(repo.plans.summary(projectId!)) })

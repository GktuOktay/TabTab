import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { unwrap } from '../../data/records'
import { repo, type PlanItemInput } from '../../repo'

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

export function usePlanActions(projectId: string | undefined) {
  const qc = useQueryClient()
  const done = () => qc.invalidateQueries({ queryKey: planKeys.all })
  return {
    ensure: useMutation({ mutationFn: () => unwrap(repo.plans.ensure(projectId!)), onSuccess: done }),
    createItem: useMutation({ mutationFn: (input: PlanItemInput) => unwrap(repo.plans.createItem(projectId!, input)), onSuccess: done }),
    deleteItem: useMutation({ mutationFn: (id: string) => unwrap(repo.plans.deleteItem(id)), onSuccess: done }),
  }
}

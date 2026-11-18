import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { unwrap } from '../../data/records'
import { repo, type BaselineInputInfo, type RunnerSettingsInfo } from '../../repo'

// spec-0007 http modu kancaları. Anahtarlar `['runner', …]`; sunucu olayı `record.changed {runner_*}` hepsini geçersiz kılar (data/live.ts).
// Çalışmalar bir olay üretir; yine de metrikler 30 sn'de bir yenilenir.

export const runnerKeys = {
  all: ['runner'] as const,
  settings: ['runner', 'settings'] as const,
  metrics: (days: number) => ['runner', 'metrics', days] as const,
}

export const useRunnerSettings = () => useQuery({ queryKey: runnerKeys.settings, queryFn: () => unwrap(repo.runner.settings()) })
export const useRunnerMetrics = (days = 7) => useQuery({ queryKey: runnerKeys.metrics(days), queryFn: () => unwrap(repo.runner.metrics(days)), refetchInterval: 30_000 })

export function useRunnerActions() {
  const qc = useQueryClient()
  const done = () => qc.invalidateQueries({ queryKey: runnerKeys.all })
  return {
    update: useMutation({ mutationFn: (p: Partial<RunnerSettingsInfo>) => unwrap(repo.runner.updateSettings(p)), onSuccess: done }),
    addBaseline: useMutation({ mutationFn: (i: BaselineInputInfo) => unwrap(repo.runner.addBaseline(i)), onSuccess: done }),
  }
}

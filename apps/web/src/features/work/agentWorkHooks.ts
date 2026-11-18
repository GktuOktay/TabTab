import { useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { unwrap } from '../../data/records'
import { DATA_SOURCE, repo, type AgentWorkSettingsInfo, type IssueClaimInfo } from '../../repo'

// WP-4 http modu kancaları: ajan masası, etkin kilitler, ayarlar. Anahtarlar `['agentwork', …]` altındadır; sunucu olayı
// `record.changed {issue_claim|agent}` hepsini geçersiz kılar (data/live.ts). "Takıldı" zamana bağlı olduğundan masa 30 sn'de bir de yenilenir.

export const agentWork = {
  all: ['agentwork'] as const,
  desk: ['agentwork', 'desk'] as const,
  claims: ['agentwork', 'claims'] as const,
  settings: ['agentwork', 'settings'] as const,
}

const useDeskHttp = () => useQuery({ queryKey: agentWork.desk, queryFn: () => unwrap(repo.agentWork.desk()), refetchInterval: 30_000 })
const useSettingsHttp = () => useQuery({ queryKey: agentWork.settings, queryFn: () => unwrap(repo.agentWork.settings()) })
const useClaimsHttp = () => useQuery({ queryKey: agentWork.claims, queryFn: () => unwrap(repo.agentWork.claims()), refetchInterval: 30_000, retry: false })

export const useAgentDesk = useDeskHttp
export const useAgentWorkSettings = useSettingsHttp

const NONE: ReadonlyMap<string, IssueClaimInfo> = new Map()
function useClaimMapHttp(): ReadonlyMap<string, IssueClaimInfo> {
  const q = useClaimsHttp()
  return useMemo(() => (q.data ? new Map(q.data.map((c) => [c.issueId, c])) : NONE), [q.data])
}
/** İş kimliği → etkin kilit. Mock modunda (QueryClient yok) ve hata/yüklenirken boş. */
export const useClaimMap: () => ReadonlyMap<string, IssueClaimInfo> = DATA_SOURCE === 'http' ? useClaimMapHttp : () => NONE

export function useAgentWorkActions() {
  const qc = useQueryClient()
  const done = () => qc.invalidateQueries({ queryKey: agentWork.all })
  return {
    forceRelease: useMutation({ mutationFn: (i: { claimId: string; reason: string }) => unwrap(repo.agentWork.forceRelease(i.claimId, i.reason)), onSuccess: done }),
    updateSettings: useMutation({ mutationFn: (p: Partial<AgentWorkSettingsInfo>) => unwrap(repo.agentWork.updateSettings(p)), onSuccess: done }),
    setPaused: useMutation({ mutationFn: (i: { agentId: string; paused: boolean }) => unwrap(repo.agentWork.setPaused(i.agentId, i.paused)), onSuccess: done }),
  }
}

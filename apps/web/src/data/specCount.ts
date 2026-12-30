import { awaitsTabtab } from '../features/specs/signHelpers'
import { useStore } from '../mocks/store'
import { DATA_SOURCE } from '../repo'
import { useServerList } from './pages'
import { useCustomerView } from './records'

// Sol menü rozeti: imza bekleyen spec sayısı. http: yalnız sunucu toplamı (`limit=1`); tüm spec'ler çekilmez (WP-18).

function useMockAwaitingSpecs(scopeIds: readonly string[]): number {
  const specs = useStore((s) => s.specs)
  return specs.filter((x) => scopeIds.includes(x.projectId) && awaitsTabtab(x)).length
}
function useHttpAwaitingSpecs(scopeIds: readonly string[], selected: readonly string[] = []): number {
  void scopeIds
  const signatureSource = useCustomerView() ? undefined : 'tabtab' // süzgeç yalnız CEO oturumunda
  return useServerList('specs', { 'f.status': 'awaiting_signature', signatureSource, project: selected.join(',') || undefined }, { pageSize: 1 }).total
}
/** `scopeIds`: kapsamdaki projeler; `selected`: seçili proje kimlikleri (boş = tümü; http sorgusu bunu kullanır). */
export const useAwaitingSpecs: (scopeIds: readonly string[], selected?: readonly string[]) => number = DATA_SOURCE === 'http' ? useHttpAwaitingSpecs : useMockAwaitingSpecs

import { useStore, type SignResult } from '../../mocks/store'
import { pushFlag } from '../../ui/flags'
import { useSpecsLocal } from './mocks'

/**
 * İmza akışı (passkey doğrulaması sonrası): kurallar ve imza anı metni store'dadır (`signSpec`, `spec.signature.body`).
 * Burada yalnız ekrana özgü iz (başlayan görevler) tutulur ve flag gösterilir; sayı store'un dönüş değerinden gelir.
 */
export function signSpecFlow(specId: string): SignResult {
  const res = useStore.getState().signSpec(specId)
  if (!res.ok) return res
  useSpecsLocal.getState().setStarted(specId, res.unblocked)
  const sp = useStore.getState().specs.find((x) => x.id === specId)
  if (res.unblocked.length) pushFlag({ channel: 'basari', title: `${res.unblocked.length} iş Yapılacak'a geçti`, description: `${sp?.key ?? specId} imzası bağlı işleri açtı.` })
  return res
}

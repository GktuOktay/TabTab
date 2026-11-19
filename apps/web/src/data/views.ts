import { useCallback, useEffect, useState } from 'react'
import { repo, type SavedViewDraft, type SavedViewInfo, type SavedViewListKey, type Result } from '../repo'

/**
 * WP-15: bir listenin kayıtlı görünümleri (sunucuda, yalnız CEO). Kanca TanStack Query'den bağımsızdır: liste testleri
 * sağlayıcısız da çalışır. Yazma sonrası liste yeniden okunur. `error`: son okumanın hata metni.
 */
export function useSavedViews(list: SavedViewListKey) {
  const [items, setItems] = useState<SavedViewInfo[]>([])
  const [error, setError] = useState<string | undefined>()
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let live = true
    void repo.views.list(list).then((r) => {
      if (!live) return
      if (r.ok) {
        setItems(r.data)
        setError(undefined)
      } else setError(r.reason)
    })
    return () => {
      live = false
    }
  }, [list, version])

  const create = useCallback(async (draft: SavedViewDraft): Promise<Result<SavedViewInfo>> => {
    const r = await repo.views.create(draft)
    if (r.ok) setVersion((v) => v + 1)
    return r
  }, [])

  const remove = useCallback(async (id: string): Promise<Result<null>> => {
    const r = await repo.views.remove(id)
    if (r.ok) setVersion((v) => v + 1)
    else setError(r.reason)
    return r
  }, [])

  return { items, error, create, remove }
}

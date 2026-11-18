import { lazy, type ComponentType } from 'react'

/* ---------- yeniden denenebilen lazy sayfa ---------- */

const retryHooks: Array<() => void> = []

/**
 * `React.lazy` gibi, ama parça yüklenemezse (ağ, eski sürüm) hata sınırı "Yeniden dene" dediğinde
 * içe aktarma yeniden başlar. (React.lazy reddedilen sözü sonsuza dek saklar.)
 */
export function lazyPage(load: () => Promise<{ default: ComponentType }>): ComponentType {
  let failed = false
  const make = () =>
    lazy(() =>
      load().catch((e: unknown) => {
        failed = true
        throw e
      }),
    )
  let Page = make()
  retryHooks.push(() => {
    if (!failed) return
    failed = false
    Page = make()
  })
  return function LazyPage() {
    return <Page />
  }
}

export function resetFailedPages() {
  retryHooks.forEach((r) => r())
}

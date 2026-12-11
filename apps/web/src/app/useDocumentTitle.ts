import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { NAV_GROUPS } from './nav'

const APP = 'TabTab'
export const NOT_FOUND_TITLE = 'Sayfa bulunamadı'

/** Üst düzey yol parçası -> sayfa adı (menü etiketleri + ek harita; docs/copy/0014-copy.md doc.title.*). */
const SECTION_TITLES: Record<string, string> = (() => {
  const map: Record<string, string> = {
    '': 'Pano',
    baslangic: 'Başlangıç',
    kurtarma: 'Kurtarma',
    onaylar: 'Onaylar',
    bildirimler: 'Bildirimler',
    ayarlar: 'Ayarlar',
    yardim: 'Yardım',
    ara: 'Ara',
  }
  for (const group of NAV_GROUPS) {
    for (const item of group.items) {
      const seg = item.to.split('?')[0]?.split('/').filter(Boolean)[0] ?? ''
      if (seg && !(seg in map)) map[seg] = item.label
    }
  }
  return map
})()

/** Yol adından sayfa adı; eşleşmeyen yol `Sayfa bulunamadı`. */
export function pageTitleForPath(pathname: string): string {
  const seg = pathname.split('/').filter(Boolean)[0] ?? ''
  return Object.hasOwn(SECTION_TITLES, seg) ? (SECTION_TITLES[seg] as string) : NOT_FOUND_TITLE
}

export function formatDocumentTitle(title?: string): string {
  return title ? `${title} · ${APP}` : APP
}

/** `document.title` = `<Sayfa> · TabTab`; başlık yoksa `TabTab`. */
export function useDocumentTitle(title?: string): void {
  useEffect(() => {
    document.title = formatDocumentTitle(title)
  }, [title])
}

/** Geçerli yoldan başlığı çözer (AppShell). */
export function useRouteDocumentTitle(): void {
  const { pathname } = useLocation()
  useDocumentTitle(pageTitleForPath(pathname))
}

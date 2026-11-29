import { useEffect } from 'react'
import { Button } from '../ui'
import { usePreferences } from './preferences'
import { useTour } from '../features/tour/tourStore'

export const TAB_TOUR_MS = 30_000

/** İlk açılışta 30 sn'lik "Tab turu" ipucu: kapatılabilir, tercihlerde saklanır. Odağı çalmaz. */
export function TabTour() {
  const { enabled, tourSeen } = usePreferences((p) => p.tab)
  const setTab = usePreferences((p) => p.setTab)
  const starterSeen = usePreferences((p) => p.starterTourSeen)
  const tourOpen = useTour((t) => t.open)
  // Başlangıç turu bitmeden (ya da açıkken) Tab turu beklesin; ikisi üst üste binmesin.
  const starterPending = !starterSeen && import.meta.env.MODE !== 'test'
  const show = enabled && !tourSeen && !starterPending && !tourOpen
  useEffect(() => {
    if (!show) return
    const t = window.setTimeout(() => setTab({ tourSeen: true }), TAB_TOUR_MS)
    return () => window.clearTimeout(t)
  }, [show, setTab])
  if (!show) return null
  return (
    <aside className="tab-tour" role="region" aria-label="Tab turu">
      <strong>Tab turu</strong>
      <ul>
        <li>Cevap alanında soluk öneri görünürse <kbd>⇥</kbd> kabul eder; yazarsanız ya da <kbd>Esc</kbd> ile kaybolur.</li>
        <li>Panoda Sıradaki kararlar listesinde <kbd>⇥</kbd> öneriyi kabul edip sonraki satıra geçer, <kbd>⇧⇥</kbd> geri döner, <kbd>↵</kbd> açar.</li>
        <li>Hiçbir şey kendiliğinden gönderilmez; onay ve imza her zaman sizde. Ayarlar &gt; Tab kısayolları'ndan kapatabilirsiniz.</li>
      </ul>
      <Button size="sm" onClick={() => setTab({ tourSeen: true })}>Anladım</Button>
    </aside>
  )
}

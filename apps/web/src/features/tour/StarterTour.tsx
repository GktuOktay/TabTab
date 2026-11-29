import { useEffect } from 'react'
import { Tour } from '../../ui'
import { usePreferences } from '../../app/preferences'
import { STARTER_STEPS } from './steps'
import { useTour } from './tourStore'

/** İlk girişte bir kez otomatik açılır. Testlerde (MODE=test) kendiliğinden açılmaz; `useTour().start()` ile elle açılır. */
export const AUTO_START_MS = 800

export function StarterTour() {
  const open = useTour((s) => s.open)
  const start = useTour((s) => s.start)
  const close = useTour((s) => s.close)
  const seen = usePreferences((p) => p.starterTourSeen)
  const setSeen = usePreferences((p) => p.setStarterTourSeen)

  useEffect(() => {
    if (seen || import.meta.env.MODE === 'test') return
    const t = window.setTimeout(start, AUTO_START_MS)
    return () => window.clearTimeout(t)
  }, [seen, start])

  const onClose = () => {
    // Bitirmek de atlamak da "görüldü" sayılır; tekrar otomatik açılmaz.
    setSeen(true)
    close()
  }
  return <Tour steps={STARTER_STEPS} open={open} onClose={onClose} />
}

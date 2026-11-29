import { CircleHelp } from 'lucide-react'
import { Button, IconButton, Popover } from '../../ui'
import { PAGE_GUIDE, type PageGuideId } from './pageGuide'
import { useTour } from './tourStore'

/** Sayfa başlığının yanındaki küçük "?": o sayfanın amacını gösterir. `PageHeader`ın `meta` alanına konur. */
export function PageGuideButton({ id }: { id: PageGuideId }) {
  const g = PAGE_GUIDE[id]
  const start = useTour((s) => s.start)
  return (
    <Popover
      className="pg-btn"
      role="dialog"
      label={`${g.title} sayfası`}
      panelClassName="pg-pop"
      trigger={(p) => (
        <IconButton size="sm" aria-label={`${g.title} sayfası ne işe yarar?`} {...p}>
          <CircleHelp size={16} strokeWidth={1.75} aria-hidden="true" />
        </IconButton>
      )}
    >
      {({ close }) => (
        <>
          <p>{g.purpose}</p>
          <p><b>Ne yaparsın:</b> {g.does}</p>
          <Button size="sm" variant="subtle" onClick={() => { close(); start() }}>Başlangıç turunu başlat</Button>
        </>
      )}
    </Popover>
  )
}

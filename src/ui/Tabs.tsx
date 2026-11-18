import { useId, type KeyboardEvent, type ReactNode } from 'react'
import { CountBadge, type CountTone } from './CountBadge'

export interface TabItem {
  id: string
  label: string
  count?: number
  countTone?: CountTone
}

export interface TabsProps {
  items: TabItem[]
  value: string
  onChange: (id: string) => void
  'aria-label': string
  /** TabPanel ile eşleşen önek; verilmezse otomatik. */
  idPrefix?: string
  className?: string
}

function tabIds(prefix: string, id: string) {
  return { tab: `${prefix}-tab-${id}`, panel: `${prefix}-panel-${id}` }
}

export function Tabs({ items, value, onChange, idPrefix, className, ...rest }: TabsProps) {
  const auto = useId()
  const prefix = idPrefix ?? auto
  const onKey = (e: KeyboardEvent) => {
    const i = items.findIndex((t) => t.id === value)
    let n: number
    if (e.key === 'ArrowRight') n = (i + 1) % items.length
    else if (e.key === 'ArrowLeft') n = (i - 1 + items.length) % items.length
    else if (e.key === 'Home') n = 0
    else if (e.key === 'End') n = items.length - 1
    else return
    e.preventDefault()
    onChange(items[n].id)
    document.getElementById(tabIds(prefix, items[n].id).tab)?.focus()
  }
  return (
    <div className={['tabs', className].filter(Boolean).join(' ')} role="tablist" aria-label={rest['aria-label']} onKeyDown={onKey}>
      {items.map((t) => {
        const ids = tabIds(prefix, t.id)
        const on = t.id === value
        return (
          <button
            key={t.id}
            id={ids.tab}
            type="button"
            role="tab"
            aria-selected={on}
            aria-controls={ids.panel}
            tabIndex={on ? 0 : -1}
            className={on ? 'on' : undefined}
            onClick={() => onChange(t.id)}
          >
            {t.label}
            {t.count !== undefined && <CountBadge value={t.count} tone={t.countTone ?? 'n'} animate={false} />}
          </button>
        )
      })}
    </div>
  )
}

/** Sekme içeriği. `idPrefix` Tabs'a verilenle aynı olmalıdır. */
export function TabPanel({ idPrefix, id, value, children }: { idPrefix: string; id: string; value: string; children: ReactNode }) {
  if (id !== value) return null
  const ids = tabIds(idPrefix, id)
  return (
    <div role="tabpanel" id={ids.panel} aria-labelledby={ids.tab} tabIndex={0}>
      {children}
    </div>
  )
}

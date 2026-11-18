import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { Check, type LucideIcon } from 'lucide-react'
import { Popover, type PopoverProps, type PopoverTriggerProps } from './Popover'
import { cx } from './cx'

export type MenuItem =
  | { type?: 'item'; id: string; label: string; icon?: LucideIcon; hint?: ReactNode; onSelect: () => void; checked?: boolean; disabled?: boolean; danger?: boolean }
  | { type: 'separator'; id: string }
  | { type: 'header'; id: string; label: string }
  /** Serbest içerik (ör. Segmented). Klavye dolaşımına girmez. */
  | { type: 'custom'; id: string; render: () => ReactNode }

export interface MenuProps {
  trigger: (props: PopoverTriggerProps, state: { open: boolean }) => ReactNode
  items: MenuItem[]
  align?: PopoverProps['align']
  placement?: PopoverProps['placement']
  label?: string
  /** Panel genişliği (px). */
  width?: number
}

function MenuList({ items, close }: { items: MenuItem[]; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const buttons = () => Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('button[role^="menuitem"]:not([disabled])') ?? [])
  useEffect(() => {
    buttons()[0]?.focus()
  }, [])
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return
    const list = buttons()
    const i = list.indexOf(document.activeElement as HTMLButtonElement)
    let n = -1
    if (e.key === 'ArrowDown') n = (i + 1) % list.length
    else if (e.key === 'ArrowUp') n = (i - 1 + list.length) % list.length
    else if (e.key === 'Home') n = 0
    else if (e.key === 'End') n = list.length - 1
    if (n >= 0) {
      e.preventDefault()
      list[n]?.focus()
    }
  }
  return (
    <div ref={ref} onKeyDown={onKey}>
      {items.map((it) => {
        if (it.type === 'separator') return <div key={it.id} className="sep" role="separator" />
        if (it.type === 'header')
          return (
            <div key={it.id} className="mh" role="presentation">
              {it.label}
            </div>
          )
        if (it.type === 'custom') return <div key={it.id}>{it.render()}</div>
        const Icon = it.icon
        return (
          <button
            key={it.id}
            type="button"
            role={it.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
            aria-checked={it.checked}
            disabled={it.disabled}
            className={cx('mi', it.danger && 'danger')}
            onClick={() => {
              it.onSelect()
              close()
            }}
          >
            {Icon && <Icon className="i" size={16} strokeWidth={1.75} aria-hidden="true" />}
            <span>{it.label}</span>
            {it.checked ? (
              <span className="k">
                <Check className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
              </span>
            ) : (
              it.hint !== undefined && <span className="k subtlest small">{it.hint}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}

/** Açılır menü (dropdown). ↑↓ Home End gezinir, Enter seçer, Esc kapatır ve odağı geri verir. */
export function Menu({ trigger, items, align, placement, label, width }: MenuProps) {
  return (
    <Popover trigger={trigger} align={align} placement={placement} role="menu" label={label} panelClassName="menu" style={width ? { width } : undefined}>
      {({ close }) => <MenuList items={items} close={close} />}
    </Popover>
  )
}

import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import { Button } from './Button'
import { Menu, type MenuItem } from './Menu'
import { SORT_OPTIONS, type SortOption } from './sort'
import type { SortState } from './DataTable'

export interface SortMenuProps {
  value: SortState
  onChange: (next: SortState) => void
  /** Varsayılan: Güncellenme, Oluşturma, Bitiş tarihi, Öncelik, Ad. */
  options?: SortOption[]
}

/** "Sırala" menüsü: alan + yön. FilterBar'ın `sort` yuvasına konur; durum `useUrlSort` ile adreste tutulur. */
export function SortMenu({ value, onChange, options = SORT_OPTIONS }: SortMenuProps) {
  const current = options.find((o) => o.key === value.key)
  const items: MenuItem[] = [
    { type: 'header', id: 'h', label: 'Sırala' },
    ...options.map((o) => ({ id: o.key, label: o.label, checked: o.key === value.key, onSelect: () => onChange({ ...value, key: o.key }) })),
    { type: 'separator', id: 's' },
    { id: 'asc', label: 'Artan', icon: ArrowUp, checked: value.dir === 'asc', onSelect: () => onChange({ ...value, dir: 'asc' }) },
    { id: 'desc', label: 'Azalan', icon: ArrowDown, checked: value.dir === 'desc', onSelect: () => onChange({ ...value, dir: 'desc' }) },
  ]
  return (
    <Menu
      label="Sırala"
      align="right"
      width={200}
      items={items}
      trigger={(p) => (
        <Button size="sm" {...p}>
          <ArrowUpDown size={16} strokeWidth={1.75} aria-hidden="true" />
          Sırala: {current?.label ?? value.key}
          {value.dir === 'asc' ? <ArrowUp size={14} strokeWidth={1.75} aria-hidden="true" /> : <ArrowDown size={14} strokeWidth={1.75} aria-hidden="true" />}
        </Button>
      )}
    />
  )
}

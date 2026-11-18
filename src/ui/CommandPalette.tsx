import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Search, type LucideIcon } from 'lucide-react'
import { useEscape, useFocusTrap } from './hooks'
import { cx } from './cx'

export interface PaletteCommand {
  id: string
  label: string
  /** Sağda gri etiket: "Git", "Oluştur", "Komut", "Proje", "Belge"… */
  group: string
  icon?: LucideIcon
  /** Aramada eşleşecek ek sözcükler. */
  keywords?: string
  run: () => void
}

export interface CommandPaletteProps {
  open: boolean
  onClose: () => void
  commands: PaletteCommand[]
  /** Tab Tab: yazılan metinle hızlı istek aç. */
  onQuickRequest?: (query: string) => void
}

const MAX_RESULTS = 50
const DOUBLE_TAB_MS = 400
const lc = (s: string) => s.toLocaleLowerCase('tr')

/** ⌘K paleti: yazdıkça süzer, ↑↓ gezer, Enter çalıştırır, Esc kapatır, Tab Tab hızlı istek. */
export function CommandPalette({ open, ...rest }: CommandPaletteProps) {
  return open ? <PaletteDialog {...rest} /> : null
}

function PaletteDialog({ onClose, commands, onQuickRequest }: Omit<CommandPaletteProps, 'open'>) {
  const [query, setQuery] = useState('')
  const [sel, setSel] = useState(0)
  const ref = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const lastTab = useRef(0)
  useFocusTrap(ref, true, () => input.current)
  useEscape(true, onClose)

  const results = useMemo(() => {
    const q = lc(query.trim())
    const list = q ? commands.filter((c) => lc(`${c.label} ${c.group} ${c.keywords ?? ''}`).includes(q)) : commands
    return list.slice(0, MAX_RESULTS)
  }, [commands, query])

  const run = (i: number) => {
    const c = results[i]
    if (!c) return
    onClose()
    c.run()
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSel((s) => Math.min(s + 1, results.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSel((s) => Math.max(s - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      run(sel)
    } else if (e.key === 'Tab' && onQuickRequest && e.target === input.current) {
      e.preventDefault()
      const now = Date.now()
      if (now - lastTab.current < DOUBLE_TAB_MS) {
        onClose()
        onQuickRequest(query)
      }
      lastTab.current = now
    }
  }
  const activeId = results[sel] ? `pal-${results[sel].id}` : undefined
  return createPortal(
    <>
      <div className="scrim on drawer-scrim" style={{ zIndex: 84 }} onMouseDown={onClose} aria-hidden="true" />
      <div ref={ref} className="palette overlay" role="dialog" aria-modal="true" aria-label="Komut paleti" onKeyDown={onKey}>
        <div className="pin">
          <Search className="i" size={20} strokeWidth={1.75} aria-hidden="true" />
          <input
            ref={input}
            role="combobox"
            aria-expanded="true"
            aria-controls="pal-list"
            aria-activedescendant={activeId}
            aria-label="Komut ara"
            placeholder="Ne yapmak istiyorsunuz?"
            autoComplete="off"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setSel(0)
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="res menu" id="pal-list" role="listbox" aria-label="Sonuçlar">
          {results.map((c, i) => {
            const Icon = c.icon
            return (
              <div key={c.id} id={`pal-${c.id}`} role="option" aria-selected={i === sel} className={cx('mi', i === sel && 'act')} onMouseMove={() => setSel(i)} onClick={() => run(i)}>
                {Icon && <Icon className="i" size={16} strokeWidth={1.75} aria-hidden="true" />}
                <span className="grow">{c.label}</span>
                <span className="k subtlest small">{c.group}</span>
              </div>
            )
          })}
          {results.length === 0 && (
            <div className="subtle" style={{ padding: 24, textAlign: 'center' }} role="status">
              Sonuç yok. {onQuickRequest && <><kbd>Tab</kbd><kbd>Tab</kbd> ile "{query}" için hızlı istek açın.</>}
            </div>
          )}
        </div>
        <div className="pf">
          <span><kbd>↑</kbd><kbd>↓</kbd> gez</span>
          <span><kbd>↵</kbd> aç</span>
          {onQuickRequest && <span><kbd>Tab</kbd><kbd>Tab</kbd> hızlı istek</span>}
        </div>
      </div>
    </>,
    document.body,
  )
}

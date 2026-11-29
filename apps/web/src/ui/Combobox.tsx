import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { cx } from './cx'
import { Field, type FieldProps, type FormSize } from './Form'

export interface ComboboxOption {
  value: string
  label: string
  disabled?: boolean
}

export interface ComboboxProps extends FieldProps {
  options: ComboboxOption[]
  value: string
  onChange: (value: string) => void
  /** Hiçbiri seçili değilken görünen metin. */
  placeholder?: string
  /** Verilirse listenin başına boş değerli ("") bir seçenek eklenir (ör. "Tüm projeler"). */
  emptyLabel?: string
  noResults?: string
  disabled?: boolean
  size?: FormSize
  id?: string
  className?: string
  boxClassName?: string
  'aria-label'?: string
}

const fold = (s: string) => s.toLocaleLowerCase('tr')

/** Aranabilir tek seçim (ARIA combobox + listbox). ↑↓ gezer, Enter seçer, Esc kapatır; uzun listeler için `Select` yerine. */
export function Combobox({ options, value, onChange, placeholder, emptyLabel, noResults = 'Eşleşme yok', disabled, size = 'md', id: idProp, className, boxClassName, label, required, help, error, ok, 'aria-label': ariaLabel }: ComboboxProps) {
  const uid = useId()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const listRef = useRef<HTMLUListElement>(null)
  const all = useMemo<ComboboxOption[]>(() => (emptyLabel === undefined ? options : [{ value: '', label: emptyLabel }, ...options]), [options, emptyLabel])
  const shown = useMemo(() => (query ? all.filter((o) => fold(o.label).includes(fold(query))) : all), [all, query])
  const current = all.find((o) => o.value === value)
  const text = current?.label ?? value

  const openList = () => {
    if (open || disabled) return
    setQuery('')
    setActive(Math.max(0, all.findIndex((o) => o.value === value)))
    setOpen(true)
  }
  const close = () => {
    setOpen(false)
    setQuery('')
  }
  const choose = (o: ComboboxOption | undefined) => {
    if (!o || o.disabled) return
    onChange(o.value)
    close()
  }
  const move = (to: number) => {
    const n = shown.length
    if (n === 0) return
    let i = ((to % n) + n) % n
    for (let k = 0; k < n && shown[i]!.disabled; k++) i = (i + (to >= active ? 1 : -1) + n) % n
    setActive(i)
  }
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (!open) openList()
      else move(active + 1)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) openList()
      else move(active - 1)
    } else if (e.key === 'Home' && open) {
      e.preventDefault()
      setActive(0)
    } else if (e.key === 'End' && open) {
      e.preventDefault()
      setActive(Math.max(0, shown.length - 1))
    } else if (e.key === 'Enter' && open) {
      e.preventDefault()
      choose(shown[active])
    } else if (e.key === 'Escape' && open) {
      // Açık liste varken Esc yalnız listeyi kapatır (üstteki iletişim kutusu kapanmasın).
      e.preventDefault()
      e.stopPropagation()
      close()
    } else if (e.key === 'Tab' && open) close()
  }

  useEffect(() => {
    if (open) listRef.current?.querySelector('.act')?.scrollIntoView?.({ block: 'nearest' })
  }, [open, active])

  return (
    <Field label={label} required={required} help={help} error={error} ok={ok} className={className} htmlFor={idProp}>
      {({ id, describedBy, invalid }) => {
        const listId = `${uid}-list`
        const activeId = open && shown[active] ? `${uid}-o${active}` : undefined
        return (
          <div className={cx('input cbx', size === 'sm' && 'sm', invalid && 'invalid', disabled && 'disabled', boxClassName)}>
            <input
              id={id}
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={open}
              aria-controls={listId}
              aria-activedescendant={activeId}
              aria-label={ariaLabel}
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              aria-required={required || undefined}
              autoComplete="off"
              disabled={disabled}
              placeholder={open ? text || placeholder : placeholder}
              value={open ? query : text}
              onFocus={openList}
              onClick={openList}
              onChange={(e) => {
                setQuery(e.target.value)
                setActive(0)
                setOpen(true)
              }}
              onKeyDown={onKey}
              onBlur={close}
            />
            <ChevronDown className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
            {open && (
              <ul ref={listRef} id={listId} role="listbox" aria-label={label ?? ariaLabel} className="cbx-list">
                {shown.map((o, i) => (
                  <li
                    key={o.value}
                    id={`${uid}-o${i}`}
                    role="option"
                    aria-selected={o.value === value}
                    aria-disabled={o.disabled || undefined}
                    className={cx('cbx-opt', i === active && 'act')}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => choose(o)}
                  >
                    <span className="grow">{o.label}</span>
                    {o.value === value && <Check className="i" size={14} strokeWidth={1.75} aria-hidden="true" />}
                  </li>
                ))}
                {shown.length === 0 && <li className="cbx-none" role="presentation">{noResults}</li>}
              </ul>
            )}
          </div>
        )
      }}
    </Field>
  )
}

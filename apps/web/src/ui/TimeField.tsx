import { useRef, type ChangeEvent, type FocusEvent, type KeyboardEvent } from 'react'
import { Clock } from 'lucide-react'
import { Popover } from './Popover'
import { Field, type FieldProps } from './Form'
import { cx } from './cx'

/** `HH:MM` (24 saat) → [saat, dakika]; geçersiz/boş değer null. */
export function parseTime(v: string | undefined): [number, number] | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(v ?? '')
  if (!m) return null
  const h = Number(m[1])
  const mi = Number(m[2])
  return h < 24 && mi < 60 ? [h, mi] : null
}

export const pad2 = (n: number) => String(n).padStart(2, '0')
const fmt = (h: number, m: number) => `${pad2(h)}:${pad2(m)}`

const HOURS = Array.from({ length: 24 }, (_, i) => i)
const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5)

export interface TimeFieldProps extends FieldProps {
  /** `HH:MM` (24 saat). Boşsa `--:--` gösterilir. */
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  id?: string
  className?: string
  /** Etiket yoksa erişilebilir ad. */
  'aria-label'?: string
  /** Segmentlerin erişilebilir adı için önek (ör. "Sessiz saat başlangıcı"). */
  name?: string
  /** Saat seçici katmanının hizası. */
  align?: 'left' | 'right'
}

/**
 * Parçalı SS : DD saat girdisi (24 saat). ↑↓ değiştirir, ←→ parçalar arası geçer, rakam yazılabilir;
 * saat simgesi saat/dakika ızgarası açar (dakika 5'er adım, serbest yazım da olur).
 */
export function TimeField({ value, onChange, disabled, label, required, help, error, ok, id: idProp, className, name, align, ...rest }: TimeFieldProps) {
  const base = name ?? rest['aria-label'] ?? label ?? 'Saat'
  const parsed = parseTime(value)
  const hRef = useRef<HTMLInputElement>(null)
  const mRef = useRef<HTMLInputElement>(null)
  const buf = useRef('')
  const cur = parsed ?? [0, 0]
  const commit = (h: number, m: number) => onChange(fmt(h, m))

  const keyOf = (seg: 0 | 1) => (e: KeyboardEvent<HTMLInputElement>) => {
    const max = seg === 0 ? 23 : 59
    const set = (n: number) => (seg === 0 ? commit(n, cur[1]) : commit(cur[0], n))
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      buf.current = ''
      const d = e.key === 'ArrowUp' ? 1 : -1
      set((cur[seg] + d + max + 1) % (max + 1))
    } else if (e.key === 'ArrowRight' && seg === 0) {
      e.preventDefault()
      mRef.current?.focus()
    } else if (e.key === 'ArrowLeft' && seg === 1) {
      e.preventDefault()
      hRef.current?.focus()
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault()
      buf.current = ''
      set(0)
    }
  }

  const typed = (seg: 0 | 1) => (e: ChangeEvent<HTMLInputElement>) => {
    const ch = e.target.value.slice(-1)
    if (!/^\d$/.test(ch)) return
    const d = Number(ch)
    const max = seg === 0 ? 23 : 59
    const first = seg === 0 ? 2 : 5 // bu rakamdan büyükse tek basışta tamamlanır
    let n: number
    let done: boolean
    if (buf.current !== '' && Number(buf.current + ch) <= max) {
      n = Number(buf.current + ch)
      done = true
    } else if (d > first) {
      n = d
      done = true
    } else {
      n = d
      done = false
    }
    buf.current = done ? '' : ch
    if (seg === 0) commit(n, cur[1])
    else commit(cur[0], n)
    if (done && seg === 0) mRef.current?.focus()
  }

  const segProps = (seg: 0 | 1) => ({
    className: 'tf-seg',
    inputMode: 'numeric' as const,
    role: 'spinbutton' as const,
    autoComplete: 'off',
    disabled,
    'aria-label': `${base}, ${seg === 0 ? 'saat' : 'dakika'}`,
    'aria-valuemin': 0,
    'aria-valuemax': seg === 0 ? 23 : 59,
    'aria-valuenow': parsed ? parsed[seg] : undefined,
    'aria-valuetext': parsed ? pad2(parsed[seg]) : 'boş',
    value: parsed ? pad2(parsed[seg]) : '--',
    onChange: typed(seg),
    onKeyDown: keyOf(seg),
    onFocus: (e: FocusEvent<HTMLInputElement>) => {
      buf.current = ''
      e.currentTarget.select()
    },
    onBlur: () => {
      buf.current = ''
    },
  })

  return (
    <Field label={label} required={required} help={help} error={error} ok={ok} className={className} htmlFor={idProp}>
      {({ id, describedBy, invalid }) => (
        <Popover
          className="tf-wrap"
          align={align}
          role="dialog"
          label={`${base}, saat seçici`}
          panelClassName="tf-pop"
          trigger={(tp, { open }) => (
            <div className={cx('input tf', invalid && 'invalid', disabled && 'disabled')} role="group" aria-label={base} aria-describedby={describedBy}>
              <input id={id} ref={hRef} aria-invalid={invalid || undefined} {...segProps(0)} />
              <span className="tf-colon" aria-hidden="true">:</span>
              <input ref={mRef} aria-invalid={invalid || undefined} {...segProps(1)} />
              <button type="button" className="tf-btn" disabled={disabled} aria-label={`${base}: saat seçiciyi ${open ? 'kapat' : 'aç'}`} {...tp}>
                <Clock size={16} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          )}
        >
          {({ close }) => (
            <div className="tf-grids">
              <div className="tf-col">
                <span className="tf-cap">Saat</span>
                <div className="tf-grid" role="group" aria-label="Saat">
                  {HOURS.map((h) => (
                    <button key={h} type="button" className="tf-cell" aria-pressed={parsed?.[0] === h} aria-label={`Saat ${pad2(h)}`} onClick={() => commit(h, cur[1])}>
                      {pad2(h)}
                    </button>
                  ))}
                </div>
              </div>
              <div className="tf-col">
                <span className="tf-cap">Dakika</span>
                <div className="tf-grid" role="group" aria-label="Dakika">
                  {MINUTES.map((m) => (
                    <button
                      key={m}
                      type="button"
                      className="tf-cell"
                      aria-pressed={parsed?.[1] === m}
                      aria-label={`Dakika ${pad2(m)}`}
                      onClick={() => {
                        commit(cur[0], m)
                        close()
                      }}
                    >
                      {pad2(m)}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </Popover>
      )}
    </Field>
  )
}

export interface TimeRangeProps {
  start: string
  end: string
  onStartChange: (v: string) => void
  onEndChange: (v: string) => void
  /** Grup etiketi (ör. "Sessiz saatler"). */
  label?: string
  disabled?: boolean
  /** Alan adı öneki; başlangıç/bitiş adlarını türetir. */
  name?: string
  className?: string
}

/** "ertesi gün 07:00'a kadar" ipucu: bitiş başlangıçtan önceyse aralık gece yarısını geçer. */
export function rangeHint(start: string, end: string): string | null {
  const a = parseTime(start)
  const b = parseTime(end)
  if (!a || !b) return null
  return b[0] * 60 + b[1] < a[0] * 60 + a[1] ? `ertesi gün ${fmt(b[0], b[1])}'a kadar` : null
}

/** Başlangıç – bitiş saat aralığı; gece yarısını geçerse ipucu gösterir. */
export function TimeRange({ start, end, onStartChange, onEndChange, label, disabled, name, className }: TimeRangeProps) {
  const n = name ?? label ?? 'Saat aralığı'
  const hint = rangeHint(start, end)
  return (
    <div className={cx('tr', className)} role="group" aria-label={label ?? n}>
      {label && <span className="tr-label">{label}</span>}
      <div className="tr-row">
        <TimeField value={start} onChange={onStartChange} disabled={disabled} name={`${n} başlangıcı`} />
        <span className="tr-dash" aria-hidden="true">–</span>
        <TimeField value={end} onChange={onEndChange} align="right" disabled={disabled} name={`${n} bitişi`} />
      </div>
      {hint && !disabled && (
        <span className="tr-hint subtle" role="status">
          {hint}
        </span>
      )}
    </div>
  )
}

import {
  useId,
  useEffect,
  useRef,
  useState,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react'
import { Check, ChevronDown, TriangleAlert, X } from 'lucide-react'
import { cx } from './cx'
import { AutoTextarea, type AutoTextareaProps } from './AutoTextarea'

/* ---------- Field ---------- */

export interface FieldProps {
  label?: string
  required?: boolean
  /** Yardım metni (etiketin altında, gri). */
  help?: ReactNode
  /** Hata metni; verilirse alan geçersiz sayılır (aria-invalid + kırmızı). Teknik ileti yazmayın. */
  error?: string
  /** Doğrulama başarılı mesajı (yeşil). */
  ok?: string
}

export interface FieldRenderProps {
  id: string
  describedBy: string | undefined
  invalid: boolean
}

/** Etiket + yardım + hata sarmalayıcı. Tek tek girdiler bunu kendileri kullanır; özel kontrol için render-prop. */
export function Field({ label, required, help, error, ok, className, children, htmlFor }: FieldProps & { className?: string; htmlFor?: string; children: (p: FieldRenderProps) => ReactNode }) {
  const id = useId()
  const helpId = `${id}-help`
  const msgId = `${id}-msg`
  const describedBy = [help ? helpId : '', error || ok ? msgId : ''].filter(Boolean).join(' ') || undefined
  return (
    <div className={cx('field', className)}>
      {label && (
        <label htmlFor={htmlFor ?? id}>
          {label} {required && <span className="req" aria-hidden="true">*</span>}
        </label>
      )}
      {children({ id: htmlFor ?? id, describedBy, invalid: Boolean(error) })}
      {help && !error && (
        <span className="help" id={helpId}>
          {help}
        </span>
      )}
      {error && (
        <span className="err-msg" id={msgId} role="alert">
          <TriangleAlert className="i" size={14} strokeWidth={1.75} aria-hidden="true" />
          {error}
        </span>
      )}
      {!error && ok && (
        <span className="ok-msg" id={msgId}>
          <Check className="i" size={14} strokeWidth={1.75} aria-hidden="true" />
          {ok}
        </span>
      )}
    </div>
  )
}

/* ---------- Input ---------- */

export type FormSize = 'sm' | 'md'

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'>, FieldProps {
  /** `sm`: yan panel için kompakt (≈28px). */
  size?: FormSize
  /** Soldaki ikon (lucide). */
  icon?: ReactNode
  /** Sağdaki öğe (girdiden SONRA çizilir; sekme sırası girdi → öğe). */
  iconEnd?: ReactNode
  /** Girdi kutusuna ek sınıf. */
  boxClassName?: string
  /** Kutu için satır içi genişlik vb. */
}

export function Input({ label, required, help, error, ok, icon, iconEnd, className, boxClassName, size = 'md', id: idProp, disabled, ...rest }: InputProps) {
  return (
    <Field label={label} required={required} help={help} error={error} ok={ok} className={className} htmlFor={idProp}>
      {({ id, describedBy, invalid }) => (
        <div className={cx('input', size === 'sm' && 'sm', invalid && 'invalid', disabled && 'disabled', boxClassName)}>
          {icon}
          <input id={id} aria-invalid={invalid || undefined} aria-describedby={describedBy} aria-required={required || undefined} disabled={disabled} {...rest} />
          {iconEnd}
        </div>
      )}
    </Field>
  )
}

/** Yerel tarih seçici (`type="date"`). Değer `YYYY-MM-DD`. */
export function DatePicker(props: Omit<InputProps, 'type'>) {
  return <Input {...props} type="date" />
}

/* ---------- Textarea ---------- */

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement>, FieldProps, Pick<AutoTextareaProps, 'ghost' | 'onAcceptGhost'> {
  /** maxLength verilmişse sağ altta "n / max" sayacı gösterilir. */
  counter?: boolean
  /** `sm`: yan panel için kompakt. */
  size?: FormSize
}

export function Textarea({ label, required, help, error, ok, className, counter, size = 'md', id: idProp, value, maxLength, disabled, ...rest }: TextareaProps) {
  const len = typeof value === 'string' ? value.length : 0
  return (
    <Field label={label} required={required} help={help} error={error} ok={ok} className={className} htmlFor={idProp}>
      {({ id, describedBy, invalid }) => (
        <>
          <div className={cx('input', size === 'sm' && 'sm', invalid && 'invalid', disabled && 'disabled')}>
            <AutoTextarea id={id} value={value} maxLength={maxLength} aria-invalid={invalid || undefined} aria-describedby={describedBy} aria-required={required || undefined} disabled={disabled} {...rest} />
          </div>
          {counter && maxLength && (
            <span className="help right" aria-hidden="true">
              {len} / {maxLength}
            </span>
          )}
        </>
      )}
    </Field>
  )
}

/* ---------- Select ---------- */

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'>, FieldProps {
  boxClassName?: string
  /** `sm`: yan panel için kompakt (≈28px). */
  size?: FormSize
  options: SelectOption[]
  /** Boş seçenek metni (ör. "Seçin"). */
  placeholder?: string
}

export function Select({ label, required, help, error, ok, options, placeholder, className, boxClassName, size = 'md', id: idProp, disabled, ...rest }: SelectProps) {
  return (
    <Field label={label} required={required} help={help} error={error} ok={ok} className={className} htmlFor={idProp}>
      {({ id, describedBy, invalid }) => (
        <div className={cx('input', size === 'sm' && 'sm', invalid && 'invalid', disabled && 'disabled', boxClassName)}>
          <select id={id} aria-invalid={invalid || undefined} aria-describedby={describedBy} aria-required={required || undefined} disabled={disabled} {...rest}>
            {placeholder !== undefined && <option value="">{placeholder}</option>}
            {options.map((o) => (
              <option key={o.value} value={o.value} disabled={o.disabled}>
                {o.label}
              </option>
            ))}
          </select>
          <ChevronDown className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
        </div>
      )}
    </Field>
  )
}

/* ---------- Checkbox / Radio / Toggle ---------- */

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'size'> {
  label: ReactNode
  /** Kısmen seçili görünüm (toplu seçim başlığı için). */
  indeterminate?: boolean
  /** `sm`: yan panel için kompakt. */
  size?: FormSize
}

export function Checkbox({ label, indeterminate, size = 'md', className, ...rest }: CheckboxProps) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = Boolean(indeterminate)
  }, [indeterminate])
  return (
    <label className={cx('check', size === 'sm' && 'sm', className)}>
      <input ref={ref} type="checkbox" aria-checked={indeterminate ? 'mixed' : undefined} {...rest} />
      <span>{label}</span>
    </label>
  )
}

export interface RadioProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label: ReactNode
}

export function Radio({ label, className, ...rest }: RadioProps) {
  return (
    <label className={cx('check', className)}>
      <input type="radio" {...rest} />
      <span>{label}</span>
    </label>
  )
}

export interface ToggleProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'size' | 'onChange'> {
  /** Görünen etiket; yoksa `aria-label` verin. */
  label?: ReactNode
  checked: boolean
  onChange: (checked: boolean) => void
  size?: 'md' | 'sm'
}

export function Toggle({ label, checked, onChange, size = 'md', className, ...rest }: ToggleProps) {
  return (
    <label className={cx('row', 'u-gap-8_cursor-pointer', className)}>
      <span className={cx('toggle', size === 'sm' && 'sm')}>
        <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} {...rest} />
      </span>
      {label !== undefined && <span>{label}</span>}
    </label>
  )
}

/* ---------- Segmented ---------- */

export interface SegmentedOption<T extends string> {
  value: T
  label: ReactNode
  disabled?: boolean
}

export interface SegmentedProps<T extends string> {
  options: SegmentedOption<T>[]
  value: T
  onChange: (value: T) => void
  'aria-label': string
  className?: string
}

/** Tek seçimli düğme grubu (radiogroup). ←→ ile gezilir. */
export function Segmented<T extends string>({ options, value, onChange, className, ...rest }: SegmentedProps<T>) {
  const ref = useRef<HTMLDivElement>(null)
  const onKey = (e: KeyboardEvent) => {
    const enabled = options.filter((o) => !o.disabled)
    const i = enabled.findIndex((o) => o.value === value)
    let n: number
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') n = (i + 1) % enabled.length
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') n = (i - 1 + enabled.length) % enabled.length
    else return
    e.preventDefault()
    onChange(enabled[n].value)
    requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus())
  }
  return (
    <div ref={ref} className={cx('seg', className)} role="radiogroup" aria-label={rest['aria-label']} onKeyDown={onKey}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} tabIndex={o.value === value ? 0 : -1} disabled={o.disabled} className={o.value === value ? 'on' : undefined} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

/* ---------- TagInput ---------- */

export interface TagInputProps extends FieldProps {
  value: string[]
  onChange: (tags: string[]) => void
  placeholder?: string
  className?: string
}

/** Etiket girdisi: Enter ekler, Backspace (boşken) sonuncuyu siler, × kaldırır. */
export function TagInput({ value, onChange, placeholder = 'Ekle, Enter', label, required, help, error, ok, className }: TagInputProps) {
  const [draft, setDraft] = useState('')
  const add = () => {
    const t = draft.trim()
    if (t && !value.includes(t)) onChange([...value, t])
    setDraft('')
  }
  return (
    <Field label={label} required={required} help={help} error={error} ok={ok} className={className}>
      {({ id, describedBy, invalid }) => (
        <div className={cx('input tags', invalid && 'invalid')}>
          {value.map((t) => (
            <span key={t} className="tag">
              {t}
              <button type="button" aria-label={`${t} etiketini kaldır`} onClick={() => onChange(value.filter((x) => x !== t))}>
                <X size={12} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </span>
          ))}
          <input
            id={id}
            value={draft}
            placeholder={placeholder}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                add()
              } else if (e.key === 'Backspace' && !draft && value.length) onChange(value.slice(0, -1))
            }}
            onBlur={add}
          />
        </div>
      )}
    </Field>
  )
}

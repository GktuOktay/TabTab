import { useRef, useState, type DragEvent } from 'react'
import { File as FileIcon, UploadCloud, X } from 'lucide-react'
import { Button } from './Button'
import { Field, type FieldProps } from './Form'
import { cx } from './cx'

export interface FileInputProps extends FieldProps {
  value: File | null
  onChange: (file: File | null) => void
  /** `input accept` biçimi: ".tabtab,application/octet-stream". Bırakılan dosya da buna göre denetlenir. */
  accept?: string
  /** En büyük boyut (bayt). Aşılırsa dosya alınmaz ve hata gösterilir. */
  maxBytes?: number
  disabled?: boolean
  id?: string
  className?: string
  /** Bırakma alanındaki yönerge. */
  hint?: string
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(2)} GB`
}

function accepted(file: File, accept: string | undefined): boolean {
  if (!accept) return true
  const name = file.name.toLowerCase()
  return accept.split(',').some((raw) => {
    const a = raw.trim().toLowerCase()
    if (!a) return false
    if (a.startsWith('.')) return name.endsWith(a)
    if (a.endsWith('/*')) return file.type.toLowerCase().startsWith(a.slice(0, -1))
    return file.type.toLowerCase() === a
  })
}

/** Dosya seçici + sürükle-bırak alanı: dosya adı ve boyutu, kaldırma, hata. */
export function FileInput({ value, onChange, accept, maxBytes, disabled, id: idProp, className, hint = 'Dosyayı buraya sürükleyin', label, required, help, error, ok }: FileInputProps) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const [local, setLocal] = useState('')
  const take = (file: File | undefined) => {
    if (!file) return
    if (!accepted(file, accept)) return setLocal(`“${file.name}” desteklenmeyen bir dosya türü.`)
    if (maxBytes !== undefined && file.size > maxBytes) return setLocal(`Dosya çok büyük (${formatBytes(file.size)}); en çok ${formatBytes(maxBytes)}.`)
    setLocal('')
    onChange(file)
  }
  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    if (!disabled) take(e.dataTransfer.files[0])
  }
  const shownError = error || local
  return (
    <Field label={label} required={required} help={help} error={shownError} ok={ok} className={className} htmlFor={idProp}>
      {({ id, describedBy, invalid }) => (
        <div
          className={cx('fdrop', over && 'over', invalid && 'invalid', disabled && 'disabled')}
          onDragOver={(e) => {
            e.preventDefault()
            if (!disabled) setOver(true)
          }}
          onDragLeave={() => setOver(false)}
          onDrop={onDrop}
        >
          <input
            ref={input}
            id={id}
            className="sr-only"
            type="file"
            accept={accept}
            tabIndex={-1}
            disabled={disabled}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            onChange={(e) => {
              take(e.target.files?.[0])
              e.target.value = ''
            }}
          />
          {value ? (
            <div className="fdrop-file" aria-live="polite">
              <FileIcon className="i" size={20} strokeWidth={1.75} aria-hidden="true" />
              <span className="fdrop-name">{value.name}</span>
              <span className="subtle small">{formatBytes(value.size)}</span>
              <Button type="button" variant="subtle" size="sm" disabled={disabled} aria-label={`${value.name} dosyasını kaldır`} onClick={() => { setLocal(''); onChange(null) }}>
                <X size={14} strokeWidth={1.75} aria-hidden="true" /> Kaldır
              </Button>
            </div>
          ) : (
            <div className="fdrop-empty">
              <UploadCloud className="i" size={24} strokeWidth={1.75} aria-hidden="true" />
              <span className="subtle" aria-live="polite">{hint}</span>
              <Button type="button" disabled={disabled} onClick={() => input.current?.click()}>Dosya seç</Button>
            </div>
          )}
        </div>
      )}
    </Field>
  )
}

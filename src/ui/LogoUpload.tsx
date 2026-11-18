import { useId, useRef, useState } from 'react'
import { ImagePlus, Trash2 } from 'lucide-react'
import { logoFileError } from '../mocks/projects'
import { Button } from './Button'
import { ProjectBadge } from './ProjectBadge'
import { cx } from './cx'

export interface LogoUploadProps {
  /** Mevcut logo (dataURL) ya da null. */
  value: string | null
  onChange: (dataUrl: string | null) => void
  /** Logo yokken önizlemede görünen kod karesi. */
  short: string
  color: string
  label?: string
}

const readAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(file)
  })

/** Kare kırpma: ortadan 256×256 PNG. Tuval yoksa (test ortamı) ya da SVG ise özgün veri döner. */
async function cropSquare(dataUrl: string, type: string): Promise<string> {
  if (type === 'image/svg+xml' || typeof Image === 'undefined' || /jsdom/i.test(navigator.userAgent)) return dataUrl
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      try {
        const side = Math.min(img.naturalWidth, img.naturalHeight)
        const c = document.createElement('canvas')
        c.width = c.height = Math.min(256, side)
        const ctx = c.getContext('2d')
        if (!ctx) return resolve(dataUrl)
        ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, c.width, c.height)
        resolve(c.toDataURL('image/png'))
      } catch {
        resolve(dataUrl)
      }
    }
    img.onerror = () => resolve(dataUrl)
    img.src = dataUrl
  })
}

/** Proje logosu yükleme: dosya seç + sürükle-bırak, PNG/SVG/JPG, en çok 512 KB, kare önizleme, kaldır. */
export function LogoUpload({ value, onChange, short, color, label = 'Logo' }: LogoUploadProps) {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const [over, setOver] = useState(false)
  const errId = useId()

  const take = async (file: File | undefined) => {
    if (!file) return
    const err = logoFileError(file)
    if (err) return setError(err)
    try {
      onChange(await cropSquare(await readAsDataUrl(file), file.type))
      setError('')
    } catch {
      setError('Dosya okunamadı. Başka bir dosya deneyin.')
    }
  }

  return (
    <div className="field logo-up">
      <span className="logo-up-l" id={`${errId}-l`}>{label}</span>
      <div
        className={cx('logo-up-box', over && 'over')}
        role="group"
        aria-labelledby={`${errId}-l`}
        aria-describedby={error ? errId : undefined}
        onDragOver={(e) => { e.preventDefault(); setOver(true) }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); void take(e.dataTransfer.files?.[0]) }}
      >
        <span className="logo-up-prev"><ProjectBadge short={short || '?'} color={color} logo={value} /></span>
        <div className="logo-up-txt">
          <span>Logoyu buraya bırakın ya da dosya seçin</span>
          <span className="subtlest small">PNG, SVG veya JPG · en çok 512 KB · kare kırpılır</span>
        </div>
        <div className="logo-up-act">
          <Button size="sm" onClick={() => input.current?.click()}><ImagePlus size={14} strokeWidth={1.75} aria-hidden="true" /> Dosya seç</Button>
          {value && <Button size="sm" variant="subtle" onClick={() => { onChange(null); setError('') }}><Trash2 size={14} strokeWidth={1.75} aria-hidden="true" /> Kaldır</Button>}
        </div>
        <input ref={input} type="file" accept="image/png,image/svg+xml,image/jpeg" className="logo-up-in" aria-label={`${label} dosyası`} tabIndex={-1} onChange={(e) => { void take(e.target.files?.[0]); e.target.value = '' }} />
      </div>
      {error && <span className="err-msg" id={errId} role="alert">{error}</span>}
    </div>
  )
}

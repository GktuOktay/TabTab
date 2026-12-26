import { useEffect, useRef, useState } from 'react'
import { Copy, Download, TriangleAlert } from 'lucide-react'
import { Button, Checkbox } from '../../ui'
import { fullDate } from '../../mocks/format'
import { copyText } from '../dashboard/agentsLib'
import { RK } from './loginCopy'
import '../setup/setup.css'
import './auth.css'
import './RecoveryKey.css'

function download(key: string): void {
  const now = new Date()
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const url = URL.createObjectURL(new Blob([`${RK.fileHeader(fullDate(now.toISOString()))}\n${key}\n`], { type: 'text/plain;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = RK.fileName(day)
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

/**
 * Anahtar ekranı (spec-0025; kurulum, sıfırlama, güvenlik kartı). Anahtar yalnız bellekte tutulur: depoya, adrese, bildirime
 * ya da canlı bölgeye yazılmaz. Yüzeyi (kart, sayfa) çağıran verir.
 */
export function RecoveryKey({ recoveryKey, continueLabel, onDone }: { recoveryKey: string; continueLabel: string; onDone: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null)
  const [saved, setSaved] = useState(false)
  const [copied, setCopied] = useState<boolean | null>(null)
  useEffect(() => heading.current?.focus(), [])
  return (
    <div className="rk">
      <h2 ref={heading} tabIndex={-1}>{RK.title}</h2>
      <p>{RK.purpose}</p>
      <div className="sw-warn">
        <TriangleAlert size={18} strokeWidth={1.75} aria-hidden="true" />
        <div>
          <p>{RK.once}</p>
          <p>{RK.keepHint}</p>
        </div>
      </div>
      <div className="rk-key" translate="no" role="group" aria-label={RK.keyLabel} tabIndex={0}>{recoveryKey}</div>
      <div className="rk-actions">
        <Button size="lg" onClick={() => void copyText(recoveryKey).then(setCopied)}>
          <Copy size={16} strokeWidth={1.75} aria-hidden="true" /> {RK.copy}
        </Button>
        <Button size="lg" onClick={() => download(recoveryKey)}>
          <Download size={16} strokeWidth={1.75} aria-hidden="true" /> {RK.download}
        </Button>
      </div>
      {copied === true && <p className="auth-done" role="status">{RK.copied}</p>}
      {copied === false && <p className="auth-error" role="alert">{RK.copyFailed}</p>}
      <Checkbox label={RK.saved} checked={saved} onChange={(e) => setSaved(e.target.checked)} />
      <Button variant="primary" size="lg" disabled={!saved} onClick={onDone}>{continueLabel}</Button>
    </div>
  )
}

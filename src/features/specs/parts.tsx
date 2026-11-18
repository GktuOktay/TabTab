import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Fingerprint, ShieldCheck, TriangleAlert } from 'lucide-react'
import type { Spec } from '../../mocks/types'
import { Button, Lozenge, Modal, Textarea } from '../../ui'
import { signSpecFlow } from './actions'
import { GATE_STATUS, SPEC_STEPS, specStep } from './mocks'
import './specs.css'

export function SpecStepper({ status }: { status: Spec['status'] }) {
  const cur = specStep(status)
  return (
    <ol className="sp-stepper" aria-label="Spec aşamaları">
      {SPEC_STEPS.map((label, i) => {
        const cls = cur > i || (cur === 3 && i === 3) ? 'done' : cur === i ? 'cur' : ''
        return (
          <li key={label} className={cls} aria-current={cur === i ? 'step' : undefined}>
            <span className="dot" aria-hidden="true">{cls === 'done' ? '✓' : i + 1}</span>
            {label}
          </li>
        )
      })}
    </ol>
  )
}

/** İmza modalı: sürüm, kapılar, passkey simülasyonu (yükleniyor → başarı). Ajan imzalayamaz. */
export function SignModal(props: { spec: Spec; open: boolean; onClose: () => void; onSigned?: (startedTasks: number) => void }) {
  return props.open ? <SignModalBody {...props} /> : null
}

function SignModalBody({ spec, open, onClose, onSigned }: { spec: Spec; open: boolean; onClose: () => void; onSigned?: (startedTasks: number) => void }) {
  const [phase, setPhase] = useState<'idle' | 'loading' | 'done'>('idle')
  const [started, setStarted] = useState(0)
  const [error, setError] = useState('')
  const timer = useRef<number | null>(null)
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current) }, [])
  const openFindings = spec.findings.filter((f) => f.open).length
  const gatesOk = spec.gates.every((g) => g.status === 'passed' || g.status === 'na')
  const ready = spec.status === 'awaiting_signature' && gatesOk && openFindings === 0

  const sign = () => {
    setPhase('loading')
    setError('')
    timer.current = window.setTimeout(() => {
      const res = signSpecFlow(spec.id)
      if (!res.ok) {
        setError(res.reason)
        setPhase('idle')
        return
      }
      setStarted(res.unblocked.length)
      setPhase('done')
      onSigned?.(res.unblocked.length)
    }, 900)
  }

  return (
    <Modal
      open={open}
      onClose={phase === 'loading' ? () => undefined : onClose}
      title={phase === 'done' ? 'İmzalandı' : `${spec.key} v${spec.version} imzala`}
      icon={phase === 'done' ? CheckCircle2 : Fingerprint}
      iconColor={phase === 'done' ? 'var(--success)' : 'var(--brand)'}
      footer={
        phase === 'done' ? (
          <Button variant="primary" onClick={onClose}>Kapat</Button>
        ) : (
          <>
            <Button onClick={onClose} disabled={phase === 'loading'}>Vazgeç</Button>
            <Button variant="warn" loading={phase === 'loading'} disabled={!ready} onClick={sign}>
              Passkey ile imzala
            </Button>
          </>
        )
      }
    >
      {phase === 'done' ? (
        <div role="status">
          <p style={{ margin: 0 }}>İmza v{spec.version} sürümüne bağlandı ve spec kilitlendi.</p>
          <p className="sp-note">{started > 0 ? `${started} bağlı görev Yapılacak durumuna geçti.` : 'Bağlı görev yok.'}</p>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          <div className="sp-kv"><span>Sürüm</span><b>v{spec.version}</b></div>
          <div>
            {spec.gates.map((g) => (
              <div className="sp-kv" key={g.name}>
                <span>{g.name}</span>
                <Lozenge tone={GATE_STATUS[g.status].tone}>{GATE_STATUS[g.status].label}</Lozenge>
              </div>
            ))}
          </div>
          {(!ready || error) && (
            <div className="sp-banner warn" role="alert">
              <TriangleAlert className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
              <span>{error || `${spec.status !== 'awaiting_signature' ? '"İmza bekliyor" aşamasında değil. ' : ''}${!gatesOk ? 'Tüm kapılar geçmedi. ' : ''}${openFindings > 0 ? `${openFindings} açık bulgu var. ` : ''}`}İmza için bunların tamamlanması gerekir.</span>
            </div>
          )}
          <div className="sp-banner info">
            <ShieldCheck className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
            <span>İmza yalnız sizin oturumunuzla, passkey doğrulamasıyla atılır. Ajan API ile imza atamaz.</span>
          </div>
        </div>
      )}
    </Modal>
  )
}

/** Gerekçe zorunlu modal (Değişiklik iste, Reddet). */
export function ReasonModal(props: ReasonModalProps) {
  return props.open ? <ReasonModalBody {...props} /> : null
}

interface ReasonModalProps {
  open: boolean
  onClose: () => void
  onSubmit: (reason: string) => void
  title: string
  label: string
  confirmLabel: string
  tone?: 'primary' | 'danger'
  help?: string
}

function ReasonModalBody({
  open,
  onClose,
  onSubmit,
  title,
  label,
  confirmLabel,
  tone = 'primary',
  help,
}: ReasonModalProps) {
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const submit = () => {
    if (!text.trim()) {
      setError('Gerekçe yazın.')
      return
    }
    onSubmit(text.trim())
    onClose()
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button variant={tone} onClick={submit}>{confirmLabel}</Button>
        </>
      }
    >
      <Textarea
        label={label}
        required
        help={help}
        value={text}
        error={error || undefined}
        onChange={(e) => {
          setText(e.target.value)
          if (e.target.value.trim()) setError('')
        }}
        rows={4}
      />
    </Modal>
  )
}

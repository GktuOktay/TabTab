import { useState } from 'react'
import type { Spec } from '@tabtab/domain'
import { Button, Modal, Textarea } from '../../ui'
import { SPEC_STEPS, specStep } from './mocks'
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

export { SignModal } from './SignModal'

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

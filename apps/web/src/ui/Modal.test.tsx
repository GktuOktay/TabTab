import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ConfirmDialog, Modal } from './Modal'

describe('Modal', () => {
  it('Esc ile kapanır, odağı ilk öğeye verir', () => {
    const onClose = vi.fn()
    render(
      <Modal open onClose={onClose} title="Başlık" footer={<button>Tamam</button>}>
        içerik
      </Modal>,
    )
    expect(screen.getByRole('dialog', { name: 'Başlık' })).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Tamam' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
  })

  it('tehlikeli işlemde ad yazılmadan onay düğmesi kapalıdır', () => {
    const onConfirm = vi.fn()
    render(<ConfirmDialog open onClose={() => undefined} onConfirm={onConfirm} tone="danger" title="Silinsin mi?" description="Geri alınamaz." confirmLabel="Kalıcı sil" typeToConfirm="InstaAnalytic" />)
    const btn = screen.getByRole('button', { name: 'Kalıcı sil' }) as HTMLButtonElement
    expect(btn.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText(/Onaylamak için/), { target: { value: 'InstaAnalytic' } })
    expect(btn.disabled).toBe(false)
    fireEvent.click(btn)
    expect(onConfirm).toHaveBeenCalled()
  })
})

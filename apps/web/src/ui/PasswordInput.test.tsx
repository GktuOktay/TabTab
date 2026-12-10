import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { PasswordInput } from './PasswordInput'

const setup = (props: Partial<React.ComponentProps<typeof PasswordInput>> = {}) => {
  const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault())
  render(
    <form onSubmit={onSubmit} aria-label="f">
      <PasswordInput label="Parola" value="gizli" onChange={() => {}} autoComplete="current-password" required {...props} />
    </form>,
  )
  return { input: document.querySelector('input') as HTMLInputElement, onSubmit }
}

describe('PasswordInput (REQ-14)', () => {
  it('varsayılan gizli, güvenlik öznitelikleri her zaman var', () => {
    const { input } = setup()
    expect(input.type).toBe('password')
    expect(input.getAttribute('spellcheck')).toBe('false')
    expect(input.getAttribute('autocapitalize')).toBe('off')
    expect(input.getAttribute('autocorrect')).toBe('off')
    expect(input.getAttribute('autocomplete')).toBe('current-password')
    expect(input.getAttribute('aria-required')).toBe('true')
  })
  it('varsayılan adlar Parolayı göster/gizle; ad durumla değişir', () => {
    setup()
    const b = screen.getByRole('button', { name: 'Parolayı göster' })
    expect(b.getAttribute('type')).toBe('button')
    fireEvent.click(b)
    expect(screen.getByRole('button', { name: 'Parolayı gizle' }).getAttribute('aria-pressed')).toBe('true')
  })
  it('sabit ad: showLabel=hideLabel; aria-pressed değişir, değer korunur, form gönderilmez', () => {
    const { input, onSubmit } = setup({ showLabel: 'Karakterleri göster', hideLabel: 'Karakterleri göster' })
    const b = screen.getByRole('button', { name: 'Karakterleri göster' })
    expect(b.getAttribute('aria-pressed')).toBe('false')
    expect(screen.getAllByLabelText(/^Parola( \*)?$/)).toHaveLength(1)
    expect(b.getAttribute('aria-label')).not.toMatch(/parola|giriş yap|kullanıcı adı/i)
    expect(input.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    input.focus()
    fireEvent.click(b)
    expect(input.type).toBe('text')
    expect(input.value).toBe('gizli')
    expect(b.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Karakterleri göster' })).toBe(b)
    expect(onSubmit).not.toHaveBeenCalled()
    fireEvent.click(b)
    expect(input.type).toBe('password')
  })
  const shown = () => {
    const r = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Parolayı göster' }))
    expect(r.input.type).toBe('text')
    return r.input
  }
  it('submit ile yeniden gizlenir', () => {
    const i = shown()
    fireEvent.submit(screen.getByRole('form'))
    expect(i.type).toBe('password')
  })
  it('pagehide ile yeniden gizlenir', () => {
    const i = shown()
    act(() => { window.dispatchEvent(new Event('pagehide')) })
    expect(i.type).toBe('password')
  })
  it('belge hidden olunca gizlenir; visible iken gizlenmez', () => {
    const i = shown()
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(i.type).toBe('text')
    const spy = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(i.type).toBe('password')
    spy.mockRestore()
  })
})

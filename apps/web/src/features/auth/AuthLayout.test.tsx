import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AuthLayout } from './AuthLayout'

const q = (c: HTMLElement, s: string) => c.querySelector(s)

describe('AuthLayout art/enter (spec-0017)', () => {
  it('prop yok: panel ve giriş animasyonu yok; kart ve tek h1 var', () => {
    const { container } = render(<AuthLayout title="Giriş">x</AuthLayout>)
    expect(q(container, '.auth-panel')).toBeNull()
    expect(q(container, '.auth-enter')).toBeNull()
    expect(q(container, '.auth-page > .auth-shell > .auth-card')).not.toBeNull()
    expect(container.querySelectorAll('h1')).toHaveLength(1)
  })

  it('art: auth-split, panel ve yan sütun; kart yan sütunda, h1 .auth-head içinde ilk öğe', () => {
    const { container } = render(<AuthLayout title="Giriş" intro="giriş metni" art footer={<span>alt</span>}>x</AuthLayout>)
    expect(q(container, 'main.auth-page.auth-split > .auth-shell.has-art > .auth-panel')).not.toBeNull()
    const card = q(container, '.auth-shell > .auth-side > .auth-center > section.auth-card[aria-labelledby="auth-title"]')!
    expect(card.firstElementChild!.classList.contains('auth-head')).toBe(true)
    expect(card.querySelector('.auth-head > h1#auth-title')!.textContent).toBe('Giriş')
    expect(card.querySelector('.auth-head > p')!.textContent).toBe('giriş metni')
    expect(q(container, '.auth-side > .auth-foot')!.textContent).toBe('alt')
    expect(container.querySelectorAll('h1')).toHaveLength(1)
    expect(q(container, '.auth-enter')).toBeNull()
  })

  it('art: yan sütunda çizgi logo, kutulu logo yok; eski art/hero kalıntısı yok', () => {
    const { container } = render(<AuthLayout title="Giriş" art enter>x</AuthLayout>)
    expect(q(container, '.auth-side > .auth-side-logo.ll-lockup')).not.toBeNull()
    expect(q(container, '.logo-mark')).toBeNull()
    expect(q(container, '.auth-art')).toBeNull()
    expect(q(container, '.lm-hero')).toBeNull()
    expect(q(container, '.auth-shell.auth-enter')).not.toBeNull()
    expect(screen.getAllByText('TabTab')).toHaveLength(2)
  })

  it('footer yoksa .auth-foot çizilmez', () => {
    const { container } = render(<AuthLayout title="Giriş" art>x</AuthLayout>)
    expect(q(container, '.auth-foot')).toBeNull()
  })

  it('yalnız enter: .auth-enter var, panel yok', () => {
    const { container } = render(<AuthLayout title="Giriş" enter>x</AuthLayout>)
    expect(q(container, '.auth-shell.auth-enter')).not.toBeNull()
    expect(q(container, '.auth-panel')).toBeNull()
  })
})

describe('AuthLayout logo (spec-0015 AC-8, spec-0017 AC-12)', () => {
  const mark = (c: HTMLElement) => c.querySelector('.auth-card .logo-lockup svg.logo-mark')!

  it('art olmayan kart: lockup TabTab bir kez, işaret aria-hidden lm-m 32; .ll-mark ve .auth-panel yok', () => {
    const { container } = render(<AuthLayout title="Giriş">x</AuthLayout>)
    expect(screen.getAllByText('TabTab')).toHaveLength(1)
    const m = mark(container)
    expect(m.getAttribute('aria-hidden')).toBe('true')
    expect(m.getAttribute('width')).toBe('32')
    expect(m.classList.contains('lm-m')).toBe(true)
    expect(q(container, '.auth-brand')).toBeNull()
    expect(q(container, '.ll-mark')).toBeNull()
    expect(q(container, '.auth-panel')).toBeNull()
  })

  it('busy varsayılan false: .lm-busy yok; busy -> kökte .lm-busy', () => {
    const a = render(<AuthLayout title="Giriş">x</AuthLayout>)
    expect(q(a.container, '.lm-busy')).toBeNull()
    a.unmount()
    const b = render(<AuthLayout title="Yükleniyor" busy>x</AuthLayout>)
    expect(mark(b.container).classList.contains('lm-busy')).toBe(true)
  })

  it('enter (art yok) -> lockup lm-in; enter yoksa yok', () => {
    const a = render(<AuthLayout title="Giriş" enter>x</AuthLayout>)
    expect(mark(a.container).classList.contains('lm-in')).toBe(true)
    a.unmount()
    const b = render(<AuthLayout title="Giriş">x</AuthLayout>)
    expect(mark(b.container).classList.contains('lm-in')).toBe(false)
  })
})

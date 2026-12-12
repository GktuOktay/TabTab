import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AuthLayout } from './AuthLayout'

const q = (c: HTMLElement, s: string) => c.querySelector(s)

describe('AuthLayout art/enter (spec-0013 AC-10)', () => {
  it('prop yok: çizim ve giriş animasyonu yok; kart ve tek h1 var', () => {
    const { container } = render(<AuthLayout title="Giriş">x</AuthLayout>)
    expect(q(container, '.auth-art')).toBeNull()
    expect(q(container, '.auth-enter')).toBeNull()
    expect(q(container, '.auth-page > .auth-shell > .auth-card')).not.toBeNull()
    expect(container.querySelectorAll('h1')).toHaveLength(1)
  })

  it('yalnız art: .auth-art var (aria-hidden, içinde svg), .auth-enter yok', () => {
    const { container } = render(<AuthLayout title="Giriş" art>x</AuthLayout>)
    const art = q(container, '.auth-shell > .auth-art')!
    expect(art.getAttribute('aria-hidden')).toBe('true')
    expect(art.querySelector('svg.auth-art-svg')).not.toBeNull()
    expect(q(container, '.auth-enter')).toBeNull()
  })

  it('art + enter: ikisi de var; .auth-enter kökü .auth-shell', () => {
    const { container } = render(<AuthLayout title="Giriş" art enter>x</AuthLayout>)
    expect(q(container, '.auth-art')).not.toBeNull()
    expect(q(container, '.auth-shell.auth-enter')).not.toBeNull()
  })

  it('yalnız enter: .auth-enter var, çizim yok', () => {
    const { container } = render(<AuthLayout title="Giriş" enter>x</AuthLayout>)
    expect(q(container, '.auth-shell.auth-enter')).not.toBeNull()
    expect(q(container, '.auth-art')).toBeNull()
  })
})

describe('AuthLayout logo (spec-0015 AC-8, AC-11)', () => {
  const mark = (c: HTMLElement) => c.querySelector('.auth-card .logo-lockup svg.logo-mark')!

  it('lockup: TabTab bir kez, işaret aria-hidden lm-m 32; eski .auth-brand yok', () => {
    const { container } = render(<AuthLayout title="Giriş">x</AuthLayout>)
    expect(screen.getAllByText('TabTab')).toHaveLength(1)
    const m = mark(container)
    expect(m.getAttribute('aria-hidden')).toBe('true')
    expect(m.getAttribute('width')).toBe('32')
    expect(m.classList.contains('lm-m')).toBe(true)
    expect(q(container, '.auth-brand')).toBeNull()
  })

  it('busy varsayılan false: .lm-busy yok; busy -> kökte .lm-busy', () => {
    const a = render(<AuthLayout title="Giriş">x</AuthLayout>)
    expect(q(a.container, '.lm-busy')).toBeNull()
    a.unmount()
    const b = render(<AuthLayout title="Yükleniyor" busy>x</AuthLayout>)
    expect(mark(b.container).classList.contains('lm-busy')).toBe(true)
  })

  it('enter -> lockup lm-in; enter yoksa yok; hero da enter alır', () => {
    const a = render(<AuthLayout title="Giriş" art enter>x</AuthLayout>)
    expect(mark(a.container).classList.contains('lm-in')).toBe(true)
    expect(q(a.container, '.auth-art svg.lm-hero.lm-in')).not.toBeNull()
    a.unmount()
    const b = render(<AuthLayout title="Giriş" art>x</AuthLayout>)
    expect(mark(b.container).classList.contains('lm-in')).toBe(false)
    expect(q(b.container, '.auth-art svg.lm-hero.lm-in')).toBeNull()
  })
})

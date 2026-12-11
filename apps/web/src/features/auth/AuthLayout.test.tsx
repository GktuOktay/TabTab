import { render } from '@testing-library/react'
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

import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { NotFoundPage } from './routes'

function show(what?: string) {
  return render(
    <MemoryRouter>
      <NotFoundPage what={what} />
    </MemoryRouter>,
  )
}

describe('NotFoundPage (spec-0014 G-3)', () => {
  it('AC-1: marka çizimi aria-hidden sarmalayıcıda, başlık ve bağlantı aynı', () => {
    const { container } = show()
    const art = container.querySelector('.auth-art-svg')
    expect(art).not.toBeNull()
    expect(art?.closest('[aria-hidden="true"]')).not.toBeNull()
    expect(screen.getAllByText('Sayfa bulunamadı').length).toBeGreaterThan(0)
    expect(screen.getByRole('link', { name: 'Sizi bekleyenlere dön' }).getAttribute('href')).toBe('/')
  })

  it('AC-1: Proje için "Proje bulunamadı"', () => {
    show('Proje')
    expect(screen.getAllByText('Proje bulunamadı').length).toBeGreaterThan(0)
  })

  it('AC-2: Inbox ikonu yok', () => {
    const { container } = show()
    expect(container.querySelector('.lucide-inbox')).toBeNull()
  })
})

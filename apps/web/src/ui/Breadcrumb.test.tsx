import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { Breadcrumb } from './Breadcrumb'

describe('Breadcrumb', () => {
  it('son öğe geçerli sayfadır, diğerleri bağlantı', () => {
    render(<MemoryRouter><Breadcrumb items={[{ label: 'İşler', to: '/isler' }, { label: 'TAB-12' }]} /></MemoryRouter>)
    const nav = screen.getByRole('navigation', { name: 'Sayfa yolu' })
    expect(within(nav).getByRole('link', { name: 'İşler' }).getAttribute('href')).toBe('/isler')
    const cur = nav.querySelector('[aria-current="page"]')
    expect(cur?.textContent).toBe('TAB-12')
    expect(within(nav).queryByRole('link', { name: 'TAB-12' })).toBeNull()
  })
  it('tek öğe (Pano) bağlantı değil', () => {
    render(<MemoryRouter><Breadcrumb items={[{ label: 'Pano', to: '/' }]} /></MemoryRouter>)
    expect(screen.queryAllByRole('link')).toHaveLength(0)
  })
  it('boş listede çizmez', () => {
    const { container } = render(<MemoryRouter><Breadcrumb items={[]} /></MemoryRouter>)
    expect(container.firstChild).toBeNull()
  })
})

import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { AppTree } from './App'

describe('AppTree (mock modu: giriş kapısı şeffaf)', () => {
  it('/ doğrudan uygulamayı açar', async () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <AppTree />
      </MemoryRouter>,
    )
    expect(await screen.findByRole('heading', { name: 'Sizi bekleyenler' })).toBeTruthy()
  })
  it('/giris oturum açık sayıldığı için uygulamaya döner', async () => {
    render(
      <MemoryRouter initialEntries={['/giris']}>
        <AppTree />
      </MemoryRouter>,
    )
    expect(await screen.findByRole('heading', { name: 'Sizi bekleyenler' })).toBeTruthy()
  })
})

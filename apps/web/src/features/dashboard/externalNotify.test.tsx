import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { repo } from '../../repo'
import { succeed } from '../../repo/types'
import { ServerNotifyPrefs } from './ServerNotifyPrefs'

const mount = () =>
  render(
    <MemoryRouter>
      <ServerNotifyPrefs />
    </MemoryRouter>,
  )
afterEach(() => vi.restoreAllMocks())

describe('dış bildirim ayarları', () => {
  it('yapılandırılmamışsa anahtarlar ve test düğmesi görünmez; yalnız ipucu çıkar', async () => {
    mount()
    expect(await screen.findByTestId('external-notify-hint')).toBeTruthy()
    expect(screen.queryByTestId('external-notify')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Test gönder' })).toBeNull()
    expect(screen.queryByLabelText(/e-posta$/)).toBeNull()
  })

  it('yalnız yapılandırılmış kanal için sütun gösterir; test gönder sonucu yazar', async () => {
    vi.spyOn(repo.notifications, 'externalStatus').mockResolvedValue(succeed({ email: { configured: true, to: ['c***@example.com'] }, ntfy: { configured: false }, deliveries: [] }))
    const test = vi.spyOn(repo.notifications, 'externalTest').mockResolvedValue(succeed({ results: [{ target: 'email' as const, ok: true, error: null }] }))
    mount()
    expect(await screen.findByTestId('external-notify')).toBeTruthy()
    expect(screen.queryByTestId('external-notify-hint')).toBeNull()
    expect(screen.getByLabelText('Sorular: e-posta')).toBeTruthy()
    expect(screen.queryByLabelText('Sorular: ntfy')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Test gönder' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('E-posta: gönderildi'))
    expect(test).toHaveBeenCalledOnce()
  })
})

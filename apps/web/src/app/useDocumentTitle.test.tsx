import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { useDocumentTitle, useRouteDocumentTitle } from './useDocumentTitle'
import { AuthLayout } from '../features/auth/AuthLayout'
import { SetupWizard } from '../features/setup/SetupWizard'
import { createMockSetupApi } from '../features/setup/setupApi'

function Probe() {
  useRouteDocumentTitle()
  const nav = useNavigate()
  return (
    <button type="button" onClick={() => nav('/plan')}>
      git
    </button>
  )
}
function at(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Probe />
    </MemoryRouter>,
  )
}
function Plain({ title }: { title?: string }) {
  useDocumentTitle(title)
  return null
}

afterEach(() => {
  document.title = ''
})

describe('document.title (spec-0014 G-4)', () => {
  it.each([
    ['/', 'Pano · TabTab'],
    ['/isler', 'İşler · TabTab'],
    ['/isler/sri-51', 'İşler · TabTab'],
    ['/ayarlar', 'Ayarlar · TabTab'],
    ['/specler', "Spec'ler · TabTab"],
    ['/baslangic', 'Başlangıç · TabTab'],
    ['/kurtarma', 'Kurtarma · TabTab'],
    ['/yok-boyle-bir-yol', 'Sayfa bulunamadı · TabTab'],
    ['/constructor', 'Sayfa bulunamadı · TabTab'],
  ])('AC-3: %s = %s', (path, expected) => {
    at(path)
    expect(document.title).toBe(expected)
  })

  it('AC-3: /giris (AuthLayout) = Giriş · TabTab', () => {
    render(
      <MemoryRouter initialEntries={['/giris']}>
        <AuthLayout title="Giriş">x</AuthLayout>
      </MemoryRouter>,
    )
    expect(document.title).toBe('Giriş · TabTab')
  })

  it('AC-3: /baslangic (SetupWizard) = Başlangıç · TabTab', () => {
    render(
      <MemoryRouter initialEntries={['/baslangic']}>
        <SetupWizard api={createMockSetupApi()} />
      </MemoryRouter>,
    )
    expect(document.title).toBe('Başlangıç · TabTab')
  })

  it('başlık yoksa TabTab', () => {
    render(<Plain />)
    expect(document.title).toBe('TabTab')
  })

  it('AC-4: rota değişince başlık güncellenir', () => {
    at('/isler')
    expect(document.title).toBe('İşler · TabTab')
    fireEvent.click(screen.getByRole('button', { name: 'git' }))
    expect(document.title).toBe('Plan · TabTab')
  })
})

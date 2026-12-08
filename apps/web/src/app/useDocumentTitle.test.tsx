import { render } from '@testing-library/react'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { act } from 'react'
import { useDocumentTitle, useRouteDocumentTitle } from './useDocumentTitle'
import { AuthLayout } from '../features/auth/AuthLayout'

let go: (to: string) => void = () => {}
function Probe() {
  useRouteDocumentTitle()
  const nav = useNavigate()
  go = (to) => nav(to)
  return null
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

  it('başlık yoksa TabTab', () => {
    render(<Plain />)
    expect(document.title).toBe('TabTab')
  })

  it('AC-4: rota değişince başlık güncellenir', () => {
    at('/isler')
    expect(document.title).toBe('İşler · TabTab')
    act(() => go('/plan'))
    expect(document.title).toBe('Plan · TabTab')
  })
})

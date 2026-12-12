import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { AppRoutes } from './routes'
import { useOverlays } from './overlays'
import { usePreferences } from './preferences'
import { useStore } from '../mocks/store'
import { useFlagStore } from '../ui/flags'

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>,
  )
}

describe('AppShell', () => {
  beforeEach(() => {
    useStore.getState().resetMock()
    useFlagStore.setState({ flags: [], ringTick: 0 })
    useOverlays.setState({ paletteOpen: false, ncOpen: false, sideCollapsed: false, mobSideOpen: false, ncTab: 'all' })
    usePreferences.setState({ theme: 'system', motion: 'full' })
    document.documentElement.removeAttribute('data-theme')
  })

  it('üç sabit çerçeveyi ve sayfanın kendi başlığını çizer', async () => {
    renderAt('/p/sr/sorular')
    expect(await screen.findByRole('heading', { level: 1, name: 'Sorular' })).toBeTruthy()
    expect(screen.getByRole('main')).toBeTruthy()
    expect(screen.getByRole('navigation', { name: 'Ana menü' })).toBeTruthy()
    expect(screen.getByRole('contentinfo', { name: 'Durum çubuğu' })).toBeTruthy()
    expect(screen.getByRole('banner')).toBeTruthy()
  })

  it('üst çubuk logosu: TabTabLogo lockup, ad bir kez, işaret aria-hidden lm-s 24 (spec-0015 AC-11)', () => {
    renderAt('/')
    const bar = screen.getByRole('banner')
    const link = within(bar).getByRole('link', { name: 'TabTab ana sayfa' })
    expect(within(bar).getAllByText('TabTab')).toHaveLength(1)
    const mark = link.querySelector('.logo-lockup > svg.logo-mark')!
    expect(mark.getAttribute('aria-hidden')).toBe('true')
    expect(mark.getAttribute('width')).toBe('24')
    expect(mark.classList.contains('lm-s')).toBe(true)
    expect(mark.classList.contains('lm-in')).toBe(false)
    expect(link.querySelector('.tile')).toBeNull()
    expect(link.querySelector('.logo-word')!.classList.contains('hide-m')).toBe(true)
  })

  it('üst çubukta üç ayrı sayaç gösterir', async () => {
    renderAt('/')
    const bar = screen.getByRole('banner')
    expect(within(bar).getByRole('button', { name: /^Sorular, \d+ açık$/ })).toBeTruthy()
    expect(within(bar).getByRole('button', { name: /^Onaylar, \d+ açık$/ })).toBeTruthy()
    expect(within(bar).getByRole('button', { name: /^Bildirimler, \d+ açık$/ })).toBeTruthy()
  })

  it('Beklenenler rozeti kapsam ve müşteri görünümüne göre sayar', async () => {
    renderAt('/')
    const bar = screen.getByRole('banner')
    expect(within(bar).getByRole('button', { name: 'Beklenenler, 4 açık' })).toBeTruthy()
    act(() => useStore.getState().completeExpectation('b-1', 'tamam'))
    expect(within(bar).getByRole('button', { name: 'Beklenenler, 3 açık' })).toBeTruthy()
    act(() => useStore.getState().setCustomerView(true))
    const customerOpen = useStore.getState().expectations.filter((e) => e.status === 'open' && e.visibility === 'customer').length
    expect(customerOpen).toBeLessThan(3)
    expect(within(bar).getByRole('button', { name: customerOpen > 0 ? `Beklenenler, ${customerOpen} açık` : 'Beklenenler' })).toBeTruthy()
  })

  it('olmayan projede "Proje bulunamadı" gösterir', async () => {
    renderAt('/p/yok/ozet')
    expect((await screen.findAllByText('Proje bulunamadı')).length).toBeGreaterThan(0)
  })

  it('⌘K paleti açar, yazdıkça süzer ve Esc kapatır', async () => {
    renderAt('/')
    fireEvent.keyDown(document, { key: 'k', metaKey: true })
    const box = await screen.findByRole('combobox', { name: 'Komut ara' })
    fireEvent.change(box, { target: { value: 'S-14' } })
    expect(screen.getAllByRole('option')).toHaveLength(1)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Komut paleti' })).toBeNull()
  })

  it('`[` sol menüyü daraltır', () => {
    renderAt('/')
    fireEvent.keyDown(document, { key: '[' })
    expect(useOverlays.getState().sideCollapsed).toBe(true)
  })

  it('sayaç bildirim merkezini ilgili sekmede açar', () => {
    renderAt('/')
    fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: /^Sorular/ }))
    const drawer = screen.getByRole('dialog', { name: 'Gelen kutusu' })
    expect(within(drawer).getByRole('tab', { name: /Sorular/ }).getAttribute('aria-selected')).toBe('true')
  })

  it('bildirim merkezinde okundu işaretlemek bildirim sayacını düşürür', () => {
    renderAt('/')
    const count = () => Number(screen.getByRole('banner').querySelector('[aria-label^="Bildirimler"]')?.getAttribute('aria-label')?.match(/\d+/)?.[0])
    const before = count()
    act(() => useOverlays.getState().openNotifications('bildirim'))
    const drawer = screen.getByRole('dialog', { name: 'Gelen kutusu' })
    fireEvent.click(within(drawer).getAllByRole('button', { name: 'Okundu say' })[0])
    expect(count()).toBe(before - 1)
  })

  it('tema ve hareket ayarı data-öznitelik ve localStorage olarak saklanır', () => {
    renderAt('/')
    act(() => usePreferences.getState().setTheme('dark'))
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(localStorage.getItem('tabtab-tema')).toBe('dark')
    act(() => usePreferences.getState().setTheme('system'))
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false)
    act(() => usePreferences.getState().setMotion('off'))
    expect(document.documentElement.getAttribute('data-motion')).toBe('off')
    expect(localStorage.getItem('tabtab-hareket')).toBe('off')
  })

  it('üst çubuk tema düğmesi açık → koyu → sistem döner, ipucu durumu söyler', () => {
    usePreferences.setState({ theme: 'light' })
    renderAt('/')
    const bar = screen.getByRole('banner')
    const btn = () => within(bar).getByRole('button', { name: /^Tema: / })
    expect(btn().getAttribute('aria-label')).toContain('Açık')
    fireEvent.click(btn())
    expect(usePreferences.getState().theme).toBe('dark')
    expect(btn().getAttribute('aria-label')).toContain('Koyu')
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    fireEvent.click(btn())
    expect(usePreferences.getState().theme).toBe('system')
    expect(btn().getAttribute('aria-label')).toContain('Sistem')
    fireEvent.click(btn())
    expect(usePreferences.getState().theme).toBe('light')
  })

  it('kullanıcı menüsünde tema/hareket yok, durum çubuğunda Hareket öğesi yok', () => {
    renderAt('/')
    fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: 'Hesap CEO' }))
    expect(screen.queryByText('Hareket')).toBeNull()
    expect(screen.queryByRole('radio', { name: 'Koyu' })).toBeNull()
    expect(screen.queryByText(/Hareket:/)).toBeNull()
  })

  it('müşteri görünümü anahtarı bandı gösterir', () => {
    renderAt('/')
    fireEvent.click(screen.getByRole('switch', { name: 'Müşteri görünümü' }))
    expect(screen.getByText(/Müşteri görünümü açık/)).toBeTruthy()
    expect(useStore.getState().customerView).toBe(true)
  })
})

describe('Sidebar Pano', () => {
  it('Pano bağlantısı diğer menü öğeleriyle aynı nav sınıfını kullanır', () => {
    render(<MemoryRouter initialEntries={['/']}><AppRoutes /></MemoryRouter>)
    const side = screen.getByRole('navigation', { name: 'Ana menü' })
    const pano = within(side).getByRole('link', { name: 'Pano' })
    const isler = within(side).getByRole('link', { name: 'İşler' })
    expect(pano.className).toContain('nav')
    expect(pano.className).toContain('on')
    expect(isler.className).toContain('nav')
    expect(pano.querySelector('svg')?.getAttribute('width')).toBe(isler.querySelector('svg')?.getAttribute('width'))
  })
})

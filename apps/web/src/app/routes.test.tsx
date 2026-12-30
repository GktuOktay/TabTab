import { render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { AppTree } from './App'
import { AppRoutes } from './routes'
import { useStore } from '../mocks/store'

/** Rota -> sayfanın kendi h1 başlığı. Yer tutucu olmayan ekranlar gerçek ekran açmalı. */
const GLOBAL: Array<[string, string]> = [
  ['/', 'Pano'],
  ['/projeler', 'Projeler'],
  ['/projeler/sr', 'Özet'],
  ['/projeler/sr?t=amac', 'Amaç'],
  ['/projeler/sr?t=ayarlar', 'Ayarlar'],
  ['/onaylar', 'Onaylar'],
  ['/bildirimler', 'Bildirimler'],
  ['/ayarlar', 'Ayarlar'],
  ['/yardim', 'Yardım'],
  ['/yardim/mcp-baglantisi', 'Yardım'],
  ['/isterler', 'Müşteri isterleri'],
  ['/sorular', 'Sorular'],
  ['/sorular/s-14', 'Docker erişimi nasıl sınırlansın?'],
  ['/kararlar', 'Kararlar'],
  ['/kararlar/adr-4', "Acil sertleştirme iki spec'e bölünür"],
  ['/specler', "Spec'ler"],
  ['/specler/spec-0004', ''],
  ['/mimari', 'Mimari'],
  ['/plan', 'Plan'],
  ['/ajanlar', 'Ajanlar'],
  ['/raporlar', 'Raporlar'],
  ['/teslimler', 'Teslimler'],
  ['/riskler', 'Riskler'],
  ['/belgeler', 'Belgeler'],
  ['/belgeler/doc-sr-yedek', 'Belge'],
]
/** İşler modülü yer tutucuları (features/issues sahibi gerçek ekranı yazınca başlıklar aynı kalır). */
const ISSUES: Array<[string, string]> = [
  ['/isler', 'İşler'],
  ['/isler/cycle', "Cycle'lar"],
  ['/isler/moduller', 'Modüller'],
  ['/isler/sri-51', 'SRI-51'],
]
/** Eski /p/:projectId/<bölüm> adresi -> yeni adres. */
const LEGACY: Array<[string, string, string]> = [
  ['/p/sr/sorular', '/sorular', 'p=sr'],
  ['/p/ia/kararlar/adr-1', '/kararlar/adr-1', 'p=ia'],
  ['/p/tt/plan?x=1', '/plan', 'p=tt'],
  ['/p/sr/ozet', '/projeler/sr', ''],
  ['/p/sr/amac', '/projeler/sr', 't=amac'],
  ['/p/sr', '/projeler/sr', ''],
  ['/ayarlar/ajanlar', '/ayarlar', 't=ajanlar'],
  ['/ayarlar/sistem', '/baslangic', 's=yedek'],
]

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>,
  )

function Where() {
  const l = useLocation()
  return <div data-testid="where">{l.pathname + l.search}</div>
}

describe('rotalar', () => {
  beforeEach(() => useStore.getState().resetMock())

  it.each([...GLOBAL, ...ISSUES])('%s kendi başlığıyla açılır', async (path, title) => {
    renderAt(path)
    const h1 = await screen.findByRole('heading', { level: 1 }, { timeout: 4000 })
    if (title) expect(h1.textContent).toContain(title)
    else expect(h1.textContent?.length).toBeGreaterThan(0)
    expect(screen.getByRole('main')).toBeTruthy()
  })

  it.each(GLOBAL.filter(([p]) => !p.startsWith('/_') && p !== '/projeler').map(([p]) => [p]))('%s yer tutucu değildir', async (path) => {
    renderAt(path)
    await screen.findByRole('heading', { level: 1 }, { timeout: 4000 })
    expect(screen.queryByText('Yakında')).toBeNull()
  })

  it.each(LEGACY)('eski adres %s yeni adrese yönlenir', async (from, path, query) => {
    render(
      <MemoryRouter initialEntries={[from]}>
        <AppRoutes />
        <Where />
      </MemoryRouter>,
    )
    await screen.findByRole('heading', { level: 1 }, { timeout: 4000 })
    await waitFor(() => {
      const w = screen.getByTestId('where').textContent ?? ''
      expect(w.startsWith(path)).toBe(true)
      if (query) expect(w).toContain(query)
    })
    // Eski adresin sorgu parametreleri korunur.
    if (from.includes('x=1')) expect(screen.getByTestId('where').textContent).toContain('x=1')
  })

  it('eski adreste olmayan bölüm bulunamadı gösterir', async () => {
    renderAt('/p/sr/yok')
    expect((await screen.findAllByText('Sayfa bulunamadı')).length).toBeGreaterThan(0)
  })

  it('eski sistem adresi yedek ekranını açar', async () => {
    render(
      <MemoryRouter initialEntries={['/ayarlar/sistem']}>
        <AppTree />
        <Where />
      </MemoryRouter>,
    )
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/baslangic?s=yedek'))
    expect(await screen.findByRole('heading', { name: /[Yy]edek/ }, { timeout: 4000 })).toBeTruthy()
    expect(screen.queryByText('Sayfa bulunamadı')).toBeNull()
  })

  it('/projeler/:projectId olmayan projede "Proje bulunamadı" gösterir', async () => {
    renderAt('/projeler/yok')
    expect((await screen.findAllByText('Proje bulunamadı')).length).toBeGreaterThan(0)
  })

  it('sol menü gruplu ve proje başına tekrar etmez', async () => {
    renderAt('/')
    const nav = screen.getByRole('navigation', { name: 'Ana menü' })
    expect(within(nav).getAllByRole('link', { name: 'Pano' })).toHaveLength(1)
    expect(within(nav).queryByRole('region', { name: 'Sizi bekleyenler' })).toBeNull()
    for (const gone of ['Onaylar', 'Beklenenler', 'Bildirimler']) expect(within(nav).queryByRole('button', { name: new RegExp(`^${gone}`) })).toBeNull()
    expect(within(nav).queryByRole('button', { name: /^Sorular/ })).toBeNull()
    for (const g of ['Çalışma', 'Bilgi', 'Müşteri']) expect(within(nav).getByRole('group', { name: g })).toBeTruthy()
    expect(within(nav).getAllByRole('link', { name: /^Projeler/ })).toHaveLength(1)
    for (const l of ['İşler', 'Plan', 'Ajanlar', 'Sorular', 'Kararlar', "Spec'ler", 'Belgeler', 'Mimari', 'Raporlar', 'İsterler', 'Teslimler', 'Riskler']) {
      expect(within(nav).getAllByRole('link', { name: new RegExp(`^${l}`) }).length).toBe(1)
    }
    expect(within(nav).queryByRole('link', { name: /^Özet/ })).toBeNull()
  })

  it('/_kit bileşen kitabını açar', async () => {
    renderAt('/_kit')
    expect(await screen.findByRole('heading', { name: 'Bileşen kitabı' })).toBeTruthy()
    expect(screen.getByRole('table', { name: 'Örnek soru listesi' })).toBeTruthy()
  })

  it('bilinmeyen adres bulunamadı sayfası gösterir', async () => {
    renderAt('/yok/burada')
    expect((await screen.findAllByText('Sayfa bulunamadı')).length).toBeGreaterThan(0)
  })

  it('olmayan kayıt "bulunamadı" gösterir, boş ekran bırakmaz', async () => {
    renderAt('/sorular/yok-boyle')
    await waitFor(() => expect(screen.getAllByText(/bulunamadı/).length).toBeGreaterThan(0))
  })
})

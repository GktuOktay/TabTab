import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { useStore } from '../../mocks/store'
import { useFlagStore } from '../../ui/flags'
import { ArchitecturePage } from './ArchitecturePage'
import { effectiveGraph } from './diagrams'

beforeAll(() => {
  Element.prototype.scrollIntoView = () => {}
})

beforeEach(() => {
  useStore.getState().resetMock()
  useStore.getState().setScope(['sr'])
  useFlagStore.setState({ flags: [], ringTick: 0 })
})

const click = (el: Element) => fireEvent.click(el)

const at = (page: React.ReactNode, path: string, route: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={route} element={page} />
      </Routes>
    </MemoryRouter>,
  )

describe('ArchitecturePage (salt okunur)', () => {
  it('kapsam dışı projenin diyagramı listelenmez, düğüm durumu bağlı işe gider', async () => {
    at(<ArchitecturePage />, '/mimari?d=sr-giris', '/mimari')
    const nav = screen.getByRole('navigation', { name: 'Diyagramlar' })
    expect(within(nav).queryByText('Kota aşımı')).toBeNull()
    expect(within(nav).getByText('Giriş akışı')).toBeTruthy()
    await waitFor(() => expect(document.querySelector('a.an-issue[title="Bağlı iş: SRI-51"]')).toBeTruthy())
    const link = document.querySelector('a.an-issue[title="Bağlı iş: SRI-51"]')!
    expect(link.getAttribute('href')).toBe('/isler/sri-51')
  })

  it('anlatım modu adım adım ilerler', async () => {
    at(<ArchitecturePage />, '/mimari?p=sr&d=sr-giris', '/mimari')
    click(screen.getByRole('button', { name: /Anlatım modu/ }))
    expect(screen.getByText(/Adım 1 \/ 5/)).toBeTruthy()
    expect((screen.getByRole('button', { name: /Önceki/ }) as HTMLButtonElement).disabled).toBe(true)
    click(screen.getByRole('button', { name: /Sonraki/ }))
    expect(screen.getByText(/Adım 2 \/ 5/)).toBeTruthy()
  })

  it('iğnelenmiş soru popover\'ında cevap formu yok; soru sayfasına bağlanır', async () => {
    at(<ArchitecturePage />, '/mimari?p=sr&d=sr-dagitim', '/mimari')
    click(screen.getByLabelText(/Soru S-14: cevap bekliyor/))
    const dlg = screen.getByRole('dialog', { name: 'Soru S-14' })
    expect(within(dlg).queryByRole('button', { name: 'Cevapla' })).toBeNull()
    expect(within(dlg).getByRole('link', { name: 'soru sayfasına' }).getAttribute('href')).toBe('/sorular/s-14')
  })

  it('mermaid sekmesi kodu salt okunur gösterir; canvas\'ta aç görsele döner', async () => {
    at(<ArchitecturePage />, '/mimari?p=sr&d=sr-giris', '/mimari')
    click(screen.getByRole('tab', { name: 'Mermaid kodu' }))
    const box = screen.getByLabelText('Mermaid kodu', { selector: 'textarea' }) as HTMLTextAreaElement
    expect(box.value).toContain('flowchart LR')
    expect(box.readOnly).toBe(true)
    expect(screen.queryByRole('button', { name: /Canvas'a uygula/ })).toBeNull()
    click(screen.getByRole('button', { name: /Canvas'ta aç/ }))
    expect(screen.getByRole('tab', { name: 'Görsel', selected: true })).toBeTruthy()
    expect(useStore.getState().diagrams.find((d) => d.id === 'sr-giris')?.version).toBe(1)
  })

  it('öneri yalnız gösterilir (Kabul/Ret yok); düğüm seçilince not/iğne formu yok', async () => {
    at(<ArchitecturePage />, '/mimari?p=sr&d=sr-giris', '/mimari')
    expect(screen.getByRole('region', { name: 'Ajan önerisi' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Kabul' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Ret' })).toBeNull()
    fireEvent.keyDown(screen.getByText('Hata iletisi').closest('.react-flow__node')!, { key: 'Enter' })
    await waitFor(() => expect(screen.getByRole('region', { name: 'Seçili düğüm' })).toBeTruthy())
    expect(screen.queryByLabelText('Düğüm notu')).toBeNull()
    expect(screen.queryByLabelText('İğneli soru başlığı')).toBeNull()
  })

  it('effectiveGraph: bekleyen öneri eklenen/silineni işaretler, ret orijinali verir', () => {
    const s = useStore.getState()
    const d = s.diagrams.find((x) => x.id === 'sr-dagitim')!
    const prop = s.diagramProposals.find((x) => x.diagramId === 'sr-dagitim')!
    expect(effectiveGraph(d, prop, true).edges.find((e) => e.id === 'ajan-sock')?.mark).toBe('removed')
    expect(effectiveGraph(d, prop, false).edges.find((e) => e.id === 'ajan-sock')?.mark).toBeUndefined()
    expect(effectiveGraph(d, { ...prop, status: 'rejected' }, true).edges.find((e) => e.id === 'ajan-sock')?.mark).toBeUndefined()
  })
})

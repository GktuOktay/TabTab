import { beforeEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { useStore } from '../../mocks/store'
import { useFlagStore } from '../../ui/flags'
import { PlanPage } from './PlanPage'
import { AgentsPage } from './AgentsPage'
import { DeliveriesPage } from './DeliveriesPage'
import { completion, stageOf } from './model'

function at(path: string, el: React.ReactElement, route: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={route} element={el} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  useStore.getState().resetMock()
  useStore.getState().setScope([])
  useFlagStore.setState({ flags: [], ringTick: 0 })
})

describe('model', () => {
  it('imza öncesi başlayan iş paketinde atlanan adım bulunur', () => {
    const s = useStore.getState()
    const wp = s.workPackages.find((w) => w.id === 'sr-wp1')!
    const info = stageOf(wp, s.issues, s.specs, s.deliveries)
    expect(info.skipped.some((x) => x.startsWith('imza'))).toBe(true)
  })

  it('ilerleme tamamlanma oranından gelir; iptaller sayılmaz', () => {
    expect(completion([{ status: 'done' }, { status: 'doing' }, { status: 'canceled' }])).toBe(50)
    expect(completion([], 30)).toBe(30)
  })
})

describe('PlanPage', () => {
  it('kanban sekmesi yok; yol haritası ve liste var', () => {
    at('/plan', <PlanPage />, '/plan')
    expect(screen.queryByRole('tab', { name: 'Pano' })).toBeNull()
    expect(screen.getByRole('tab', { name: 'Yol haritası' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Liste' })).toBeTruthy()
  })

  it('tüm projelerde her proje kendi satırlarıyla görünür, fazlar /isler bağlantısıdır', () => {
    useStore.getState().setScope([])
    at('/plan', <PlanPage />, '/plan')
    const s = useStore.getState()
    for (const p of s.projects) expect(screen.getByRole('region', { name: `${p.title} yol haritası` })).toBeTruthy()
    const m = s.modules.find((x) => x.projectId === 'sr')!
    const link = screen.getAllByRole('link').find((l) => l.getAttribute('href') === `/isler?p=sr&module=${m.id}`)
    expect(link).toBeTruthy()
  })

  it('kapsam tek projeye daralınca diğer projeler yol haritasından çıkar', () => {
    useStore.getState().setScope(['sr'])
    at('/plan', <PlanPage />, '/plan')
    const s = useStore.getState()
    expect(screen.getByRole('region', { name: `${s.projects.find((p) => p.id === 'sr')!.title} yol haritası` })).toBeTruthy()
    expect(screen.queryByRole('region', { name: `${s.projects.find((p) => p.id === 'ia')!.title} yol haritası` })).toBeNull()
  })

  it('liste: faz tablosu bitiş tarihine göre artan, Proje sütunu çoklu kapsamda; sıralama menüsü var', () => {
    useStore.getState().setScope([])
    at('/plan', <PlanPage />, '/plan')
    fireEvent.click(screen.getByRole('tab', { name: 'Liste' }))
    const table = screen.getByRole('table', { name: 'Fazlar ve kilometre taşları' })
    expect(within(table).getByRole('columnheader', { name: /Proje/ })).toBeTruthy()
    expect(within(table).getByRole('columnheader', { name: /Bitiş/ }).getAttribute('aria-sort')).toBe('ascending')
    expect(screen.getByRole('button', { name: /Sırala/ })).toBeTruthy()
  })

  it('liste: tek projede Proje sütunu gizli', () => {
    useStore.getState().setScope(['sr'])
    at('/plan', <PlanPage />, '/plan')
    fireEvent.click(screen.getByRole('tab', { name: 'Liste' }))
    expect(within(screen.getByRole('table', { name: 'Fazlar ve kilometre taşları' })).queryByRole('columnheader', { name: /Proje/ })).toBeNull()
  })

  it('müşteri görünümünde yalnız müşteri planı gösterilir; işler /isler/:id bağlantısı', () => {
    useStore.getState().setCustomerView(true)
    useStore.getState().setScope(['sr'])
    at('/plan', <PlanPage />, '/plan')
    expect(screen.queryByRole('tab', { name: 'Yol haritası' })).toBeNull()
    expect(screen.getByText('Stabilizasyon')).toBeTruthy()
    expect(screen.queryByText('Docker allowlist kabul ölçütleri')).toBeNull()
    const link = screen.getByRole('link', { name: 'Başarısız giriş sınırlaması' })
    expect(link.getAttribute('href')).toMatch(/^\/isler\//)
  })
})

describe('AgentsPage', () => {
  it('aşama panosunda atlanan kapı kırmızı uyarı olarak görünür', () => {
    at('/ajanlar', <AgentsPage />, '/ajanlar')
    fireEvent.click(screen.getByRole('tab', { name: 'Aşama panosu' }))
    const alerts = screen.getAllByRole('alert')
    expect(alerts.some((a) => /Atlandı: imza \(spec-0004\)/.test(a.textContent ?? ''))).toBe(true)
  })

  it('aşama panosu proje rozetli; kapsam daralınca diğer projenin iş paketleri çıkar', () => {
    useStore.getState().setScope(['sr'])
    at('/ajanlar', <AgentsPage />, '/ajanlar')
    fireEvent.click(screen.getByRole('tab', { name: 'Aşama panosu' }))
    const wps = useStore.getState().workPackages
    const other = wps.find((w) => w.projectId !== 'sr')!
    expect(screen.queryByText(other.title)).toBeNull()
    expect(screen.getByText(wps.find((w) => w.projectId === 'sr')!.title)).toBeTruthy()
  })

  it('ajan masası şu anki işi /isler/:id bağlantısı olarak gösterir', () => {
    at('/ajanlar', <AgentsPage />, '/ajanlar')
    expect(screen.getByText('Takıldı')).toBeTruthy()
    const issue = useStore.getState().issues.find((i) => i.id === 'sri-51')!
    const link = screen.getByRole('link', { name: new RegExp(issue.key) })
    expect(link.getAttribute('href')).toBe('/isler/sri-51')
  })

  it('kapsam dışı işteki ajan için işe bağlantı verilmez', () => {
    useStore.getState().setScope(['ia'])
    at('/ajanlar', <AgentsPage />, '/ajanlar')
    expect(screen.queryByRole('link', { name: /SRI-51/ })).toBeNull()
    expect(screen.getAllByText('Kapsam dışı bir projede çalışıyor').length).toBeGreaterThan(0)
  })

  it('ajan duraklatma çalışır', () => {
    at('/ajanlar', <AgentsPage />, '/ajanlar')
    fireEvent.click(screen.getByRole('button', { name: /React mühendisi duraklat/ }))
    expect(useStore.getState().agents.find((a) => a.id === 'react-engineer')?.paused).toBe(true)
  })
})

describe('DeliveriesPage', () => {
  it('tüm kapsamda Proje sütunu var ve teslim tarihi azalan sıralı (en yeni üstte)', () => {
    at('/teslimler', <DeliveriesPage />, '/teslimler')
    const table = screen.getByRole('table', { name: 'Teslimler' })
    expect(within(table).getByRole('columnheader', { name: /Proje/ })).toBeTruthy()
    expect(within(table).getByRole('columnheader', { name: /Teslim tarihi/ }).getAttribute('aria-sort')).toBe('descending')
    const rows = within(table).getAllByRole('row').slice(1)
    const keys = rows.map((r) => /TSL-\d/.exec(r.textContent ?? '')?.[0])
    const s = useStore.getState().deliveries
    const expected = [...s].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map((d) => d.key)
    expect(keys).toEqual(expected)
  })

  it('kapsam tek projeye daralınca diğer projenin teslimi çıkar, Proje sütunu gizlenir', () => {
    useStore.getState().setScope(['sr'])
    at('/teslimler', <DeliveriesPage />, '/teslimler')
    expect(screen.getByText(/TSL-3/)).toBeTruthy()
    expect(screen.queryByText(/TSL-2/)).toBeNull()
    expect(within(screen.getByRole('table', { name: 'Teslimler' })).queryByRole('columnheader', { name: /Proje/ })).toBeNull()
  })

  it('müşteri görünümünde iç teslimler gizlenir', () => {
    useStore.getState().setCustomerView(true)
    at('/teslimler', <DeliveriesPage />, '/teslimler')
    expect(screen.getByText(/TSL-1/)).toBeTruthy()
    expect(screen.queryByText(/TSL-3/)).toBeNull()
  })
})

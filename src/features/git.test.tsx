import { render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { useStore } from '../mocks/store'
import { useFlagStore } from '../ui/flags'
import { IssueDetailPage } from './issues/IssueDetailPage'
import { SettingsPage } from './dashboard/SettingsPage'
import { ProjectInfoCard } from './dashboard/ProjectInfo'
import { useProjectStats } from './dashboard/mocks'
import { DeliveriesPage } from './work/DeliveriesPage'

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
  useFlagStore.setState({ flags: [], ringTick: 0 })
})

describe('git arayüzü', () => {
  it('iş detayı: Bağlantılar > Kod alt bölümü PR, CI durumu ve commit gösterir', () => {
    at('/isler/sri-42', <IssueDetailPage />, '/isler/:id')
    const code = screen.getByRole('region', { name: 'Kod' })
    const pr = within(code).getByRole('link', { name: /#131 Docker socket proxy/ })
    expect(pr.getAttribute('href')).toBe('https://git.sahra.example/sr-ims/pull/131')
    expect(within(code).getByText('Açık')).toBeTruthy()
    expect(within(code).getByText('CI: Çalışıyor')).toBeTruthy()
    expect(within(code).getAllByText('Commit')).toHaveLength(2)
    expect(within(code).getByText('a1f3c9e')).toBeTruthy()
  })

  it('iş detayı: PR\'ı olmayan işte Kod bölümü çizilmez; müşteri görünümünde Bağlantılar yok', () => {
    at('/isler/sri-44', <IssueDetailPage />, '/isler/:id')
    expect(screen.queryByRole('region', { name: 'Kod' })).toBeNull()
  })

  it('müşteri görünümünde iş detayında kod bağlantısı gösterilmez', () => {
    const issue = useStore.getState().issues.find((i) => i.key === 'SRI-46')!
    useStore.getState().setCustomerView(true)
    at(`/isler/${issue.id}`, <IssueDetailPage />, '/isler/:id')
    expect(screen.queryByRole('region', { name: 'Kod' })).toBeNull()
  })

  it('Ayarlar > Genel: ürün deposu ayrı kartta, proje depoları orada yok', () => {
    at('/ayarlar', <SettingsPage />, '/ayarlar')
    const card = screen.getByRole('heading', { name: /Ürün deposu/ }).closest('section, div')!.parentElement!
    expect(within(card).getByText('https://git.tabtab.example/tabtab/tabtab')).toBeTruthy()
    expect(within(card).getByText(/1 açık PR/)).toBeTruthy()
    expect(screen.queryByText('https://git.sahra.example/sr-ims')).toBeNull()
  })

  it('proje bilgi kartı: yalnız o projenin depoları (ürün deposu karışmaz)', () => {
    function C() {
      const p = useStore.getState().projects.find((x) => x.id === 'sr')!
      const stats = useProjectStats([p])
      return <ProjectInfoCard p={p} stats={stats[p.id]} onEdit={() => {}} />
    }
    at('/', <C />, '/')
    const list = screen.getByRole('list', { name: 'Depolar' })
    expect(within(list).getByText('https://git.sahra.example/sr-ims')).toBeTruthy()
    expect(within(list).getByText(/2 açık PR/)).toBeTruthy()
    expect(screen.queryByText(/git\.tabtab\.example\/tabtab\/tabtab$/)).toBeNull()
  })

  it('Teslimler: PR numarası depodaki PR bağlantısına gider; müşteri görünümünde düz metin', () => {
    useStore.getState().setScope(['sr'])
    const { unmount } = at('/teslimler', <DeliveriesPage />, '/teslimler')
    const row = screen.getByText(/TSL-3/).closest('tr')!
    const link = within(row).getByRole('link', { name: /Pull request #131/ })
    expect(link.getAttribute('href')).toBe('https://git.sahra.example/sr-ims/pull/131')
    unmount()
    useStore.getState().setCustomerView(true)
    at('/teslimler', <DeliveriesPage />, '/teslimler')
    expect(screen.queryByRole('link', { name: /Pull request/ })).toBeNull()
  })
})

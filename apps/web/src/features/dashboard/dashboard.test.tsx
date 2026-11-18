import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { useStore } from '../../mocks/store'
import { selectCountsFor } from '../../mocks/test-helpers'
import { WaitingPage } from './WaitingPage'
import { ProjectsPage } from './ProjectsPage'
import { ProjectFormModal } from './ProjectFormModal'
import { ProjectInfoCard } from './ProjectInfo'
import { useProjectStats } from './mocks'

const wrap = (ui: React.ReactNode, at = '/') => render(<MemoryRouter initialEntries={[at]}>{ui}</MemoryRouter>)
const kpi = (name: string) => screen.getByRole('link', { name: new RegExp(`^${name}: `) })
const kpiN = (name: string) => Number(kpi(name).getAttribute('aria-label')!.split(': ')[1])

describe('dashboard', () => {
  beforeEach(() => act(() => useStore.getState().resetMock()))

  it('pano KPI kartları store ile aynı ve canlı güncellenir', () => {
    wrap(<WaitingPage />)
    const c = selectCountsFor(useStore.getState())
    expect(kpiN('Açık sorular')).toBe(c.questions)
    expect(kpiN('İmza/onay bekleyen')).toBe(c.approvals)
    expect(kpiN('Beklenenler')).toBe(c.expectations)
    const open = useStore.getState().questions.find((q) => q.status === 'open')!
    act(() => useStore.getState().answerQuestion(open.id, { optionId: null, custom: 'x' }))
    expect(kpiN('Açık sorular')).toBe(c.questions - 1)
  })

  it('KPI kartları ilgili listeye gider', () => {
    wrap(<WaitingPage />)
    expect(kpi('Açık sorular').getAttribute('href')).toMatch(/^\/sorular/)
    expect(kpi('İmza/onay bekleyen').getAttribute('href')).toMatch(/^\/onaylar/)
    expect(kpi('Okunmamış bildirim').getAttribute('href')).toMatch(/^\/bildirimler/)
    expect(kpi('Geciken işler').getAttribute('href')).toContain('/isler?qk=overdue')
    expect(kpi('Engelli işler').getAttribute('href')).toContain('f.status=blocked')
    expect(kpi('Beklenenler').getAttribute('href')).toContain('k=beklenen')
  })

  it('Sıradaki kararların soru ve onayı birleştirir; acil önce, satırdan Cevapla/İmzala', () => {
    wrap(<WaitingPage />)
    const list = screen.getByRole('list', { name: 'Sıradaki kararlar' })
    const rows = within(list).getAllByRole('listitem')
    expect(rows.length).toBeGreaterThan(0)
    expect(within(list).getAllByRole('button', { name: /cevapla$/ }).length).toBeGreaterThan(0)
    expect(within(rows[0]).getByText('Acil')).toBeTruthy()
    const firstNonUrgent = rows.findIndex((r) => !within(r).queryByText('Acil'))
    if (firstNonUrgent >= 0) rows.slice(firstNonUrgent).forEach((r) => expect(within(r).queryByText('Acil')).toBeNull())
  })

  it('Projeler listesi aktif cycle ilerlemesini ve sizden bekleyenleri gösterir', () => {
    wrap(<WaitingPage />)
    const list = screen.getByRole('list', { name: 'Projeler' })
    expect(within(list).getAllByRole('progressbar', { name: /Cycle/ }).length).toBeGreaterThan(0)
    expect(within(list).getAllByText(/bekliyor|Sizden bekleyen yok/).length).toBe(useStore.getState().projects.length)
    expect(within(list).queryByText(/Risk/)).toBeNull()
  })

  it('proje filtresi aramaya göre daraltır', () => {
    wrap(<ProjectsPage />)
    fireEvent.click(screen.getByRole('radio', { name: 'Liste' }))
    const table = screen.getByRole('table', { name: 'Projeler' })
    expect(within(table).getAllByRole('row').length).toBeGreaterThan(3)
    fireEvent.change(screen.getByRole('searchbox', { name: /ara/i }), { target: { value: 'InstaAnalytic' } })
    expect(within(screen.getByRole('table', { name: 'Projeler' })).getAllByRole('row')).toHaveLength(2)
  })

  it('müşteri görünümünde yalnız müşteriye açık kayıtlar sayılır', () => {
    const s = useStore.getState()
    const internalOpen = s.questions.filter((q) => q.status === 'open' && q.visibility === 'internal').length
    expect(internalOpen).toBeGreaterThan(0)
    act(() => useStore.getState().setCustomerView(true))
    wrap(<WaitingPage />)
    const customerOpen = s.questions.filter((q) => q.status === 'open' && q.visibility === 'customer').length
    expect(kpiN('Açık sorular')).toBe(customerOpen)
    expect(screen.getByText(/Müşteri görünümü/)).toBeTruthy()
  })
})

import { Route, Routes } from 'react-router-dom'
import { OverviewPage } from './OverviewPage'
import { GoalPage } from './GoalPage'
import { RisksPage } from './RisksPage'
import { NotificationsPage } from './NotificationsPage'
import { SettingsPage } from './SettingsPage'

describe('proje ve genel sayfalar', () => {
  beforeEach(() => act(() => useStore.getState().resetMock()))
  it.each([
    ['ozet', <OverviewPage key="o" />, 'Özet'],
    ['amac', <GoalPage key="g" />, 'Amaç'],
    ['riskler', <RisksPage key="r" />, 'Riskler'],
  ])('%s çizilir', (path, el, title) => {
    wrap(<Routes><Route path="/projeler/:projectId" element={el} /><Route path="/riskler" element={el} /></Routes>, path === 'riskler' ? '/riskler' : '/projeler/sr')
    expect(screen.getByRole('heading', { level: 1, name: title })).toBeTruthy()
  })
  it('ayarlar görünümde Animasyonlar açıklamasını gösterir, Hareket yok', () => {
    wrap(<SettingsPage />)
    expect(screen.getByText('Animasyonlar')).toBeTruthy()
    expect(screen.getByText(/Azaltılmış: yalnız solma; Kapalı: animasyon yok\./)).toBeTruthy()
    expect(screen.queryByText('Hareket')).toBeNull()
  })
  it('bildirim panelinden şık seçmek soruyu cevaplar (F-120); onay bildiriminde yalnız "Onayı aç" vardır, otomatik onay yok', async () => {
    const st = useStore.getState()
    const n = st.notifications.find((x) => x.kind === 'soru' && !x.read && st.questions.some((q) => q.id === x.recordId && q.status === 'open'))!
    const q = st.questions.find((x) => x.id === n.recordId)!
    wrap(<NotificationsPage />)
    const btn = screen.getAllByRole('button', { name: `${n.title}: ${q.options[0].label} şıkkını seç` })[0]
    fireEvent.click(btn)
    await waitFor(() => expect(useStore.getState().questions.find((x) => x.id === q.id)!.status).not.toBe('open'))
    const ap = useStore.getState().notifications.find((x) => x.kind === 'onay' && !x.read)
    if (ap) {
      const row = screen.getByText(ap.title).closest('span')!.parentElement!
      expect(within(row).getByRole('link', { name: 'Onayı aç' })).toBeTruthy()
      expect(within(row).queryByRole('button')).toBeNull()
    }
    expect(useStore.getState().approvals.filter((a) => a.status === 'pending').length).toBeGreaterThan(0)
  })
  it('bildirimler ve ayarlar çizilir', () => {
    wrap(<NotificationsPage />)
    expect(screen.getByRole('table', { name: 'Bildirimler' })).toBeTruthy()
    wrap(<SettingsPage />)
    expect(screen.getAllByRole('table').length).toBeGreaterThan(1)
  })
})

describe('kapsam ve sıralama', () => {
  beforeEach(() => act(() => useStore.getState().resetMock()))
  it('kapsam tek projeye inince sayaçlar ve proje tablosu daralır', () => {
    const s = useStore.getState()
    const pid = s.projects[0].id
    const want = s.questions.filter((q) => q.status === 'open' && q.projectId === pid).length
    act(() => useStore.getState().setScope([pid]))
    wrap(<WaitingPage />)
    expect(kpiN('Açık sorular')).toBe(want)
    expect(within(screen.getByRole('list', { name: 'Projeler' })).getAllByRole('listitem')).toHaveLength(1)
  })
  it('çoklu kapsamda riskler Proje sütunu gösterir, tek projede gizler', () => {
    wrap(<RisksPage />, '/riskler')
    expect(screen.getByRole('columnheader', { name: /Proje/ })).toBeTruthy()
    act(() => useStore.getState().setScope([useStore.getState().projects[0].id]))
    expect(screen.queryByRole('columnheader', { name: /Proje/ })).toBeNull()
  })
  it('varsayılan sıralama Güncellenme azalan: proje listesi en yeni üstte', () => {
    wrap(<ProjectsPage />)
    fireEvent.click(screen.getByRole('radio', { name: 'Liste' }))
    const th = screen.getByRole('columnheader', { name: /Güncellenme/ })
    expect(th.getAttribute('aria-sort')).toBe('descending')
  })
})

describe('proje bilgi kartları ve formu', () => {
  beforeEach(() => act(() => useStore.getState().resetMock()))

  it('kart görünümü müşteri, durum ve sayaçları gösterir', () => {
    wrap(<ProjectsPage />)
    expect(screen.getByText(/Sahra Lojistik/)).toBeTruthy()
    expect(screen.getAllByText('Açık iş').length).toBe(4)
    expect(screen.getAllByText('İmza').length).toBe(4)
    expect(screen.getByText('Beklemede')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Yeni proje/ })).toBeTruthy()
  })

  it('Yeni proje formu adsız kaydetmez, adla proje oluşturur', async () => {
    let created = ''
    wrap(<ProjectFormModal open onClose={() => {}} onCreated={(p) => (created = p.id)} />)
    fireEvent.click(screen.getByRole('button', { name: 'Projeyi oluştur' }))
    expect(screen.getByText('Proje adı gerekli.')).toBeTruthy()
    expect(useStore.getState().projects).toHaveLength(4)
    fireEvent.change(screen.getByLabelText(/Proje adı/), { target: { value: 'Deneme Projesi' } })
    fireEvent.change(screen.getByLabelText('Müşteri'), { target: { value: 'Test A.Ş.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Projeyi oluştur' }))
    await waitFor(() => expect(created).not.toBe(''))
    const p = useStore.getState().projects.find((x) => x.id === created)!
    expect(p.title).toBe('Deneme Projesi')
    expect(p.client).toBe('Test A.Ş.')
    expect(p.short).toBe('DP')
  })

  it('düzenleme formu mevcut projeyi günceller', () => {
    wrap(<ProjectFormModal open projectId="sr" onClose={() => {}} />)
    fireEvent.change(screen.getByLabelText('Müşteri'), { target: { value: 'Değişti Ltd.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }))
    expect(useStore.getState().projects.find((p) => p.id === 'sr')!.client).toBe('Değişti Ltd.')
  })

  it('geçersiz bağlantı adresini reddeder', () => {
    wrap(<ProjectFormModal open projectId="sr" onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: /Bağlantı ekle/ }))
    fireEvent.change(screen.getByLabelText('Bağlantı 3 adresi'), { target: { value: 'javascript:alert(1)' } })
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }))
    expect(screen.getByText(/http:\/\/ ya da https/)).toBeTruthy()
  })

  it('Proje bilgileri kartı alanları gösterir ve Düzenle çağırır', () => {
    let edited = false
    function C() {
      const p = useStore.getState().projects[0]
      const stats = useProjectStats([p])
      return <ProjectInfoCard p={p} stats={stats[p.id]} onEdit={() => (edited = true)} />
    }
    wrap(<C />)
    expect(screen.getByText('Proje bilgileri')).toBeTruthy()
    expect(screen.getByText('Canlı site')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Düzenle/ }))
    expect(edited).toBe(true)
  })
})

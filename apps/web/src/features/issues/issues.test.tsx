import { beforeEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { useStore } from '../../mocks/store'
import { useFlagStore } from '../../ui/flags'
import { IssuesPage } from './IssuesPage'
import { IssueDetailPage } from './IssueDetailPage'
import { CyclesPage } from './CyclesPage'
import { ModulesPage } from './ModulesPage'
import { DISPLAY_DEFAULT, useDisplay } from './hooks'

function at(path: string, el: React.ReactElement, route = '/isler') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={route} element={el} />
      </Routes>
    </MemoryRouter>,
  )
}
const issue = (key: string) => useStore.getState().issues.find((t) => t.key === key)!

beforeEach(() => {
  useStore.getState().resetMock()
  useFlagStore.setState({ flags: [], ringTick: 0 })
  useDisplay.setState({ ...DISPLAY_DEFAULT })
})

describe('Pano', () => {
  it('sürükle-bırak ile durum değişir', () => {
    useDisplay.setState({ layout: 'board' })
    at('/isler', <IssuesPage />)
    const t = issue('SRI-48')
    expect(t.status).toBe('doing')
    const card = document.querySelector(`[data-issue="${t.id}"]`)!
    const data: Record<string, string> = {}
    const dataTransfer = { setData: (k: string, v: string) => (data[k] = v), getData: (k: string) => data[k], effectAllowed: '' }
    fireEvent.dragStart(card, { dataTransfer })
    fireEvent.drop(screen.getByRole('region', { name: 'İncelemede' }), { dataTransfer })
    expect(issue('SRI-48').status).toBe('review')
  })

  it('klavye alternatifi: Taşı menüsü durumu değiştirir', () => {
    useDisplay.setState({ layout: 'board' })
    at('/isler', <IssuesPage />)
    fireEvent.click(screen.getByRole('button', { name: 'SRI-48 taşı' }))
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Tamam' }))
    expect(issue('SRI-48').status).toBe('done')
  })

  it('başka projeye taşıma reddedilir', () => {
    useDisplay.setState({ layout: 'board', group: 'project' })
    at('/isler', <IssuesPage />)
    const t = issue('SRI-48')
    const card = document.querySelector(`[data-issue="${t.id}"]`)!
    const data: Record<string, string> = {}
    const dataTransfer = { setData: (k: string, v: string) => (data[k] = v), getData: (k: string) => data[k], effectAllowed: '' }
    fireEvent.dragStart(card, { dataTransfer })
    fireEvent.drop(screen.getByRole('region', { name: 'InstaAnalytic' }), { dataTransfer })
    expect(issue('SRI-48').projectId).toBe(t.projectId)
  })
})

describe('İş oluştur', () => {
  it('modaldan iş oluşturur; C kısayolu açar', () => {
    at('/isler', <IssuesPage />)
    const before = useStore.getState().issues.length
    fireEvent.keyDown(document.body, { key: 'c' })
    const dlg = screen.getByRole('dialog', { name: 'İş oluştur' })
    fireEvent.change(within(dlg).getByLabelText(/Başlık/), { target: { value: 'Yeni deneme işi' } })
    fireEvent.click(within(dlg).getByRole('button', { name: 'İş oluştur' }))
    const s = useStore.getState()
    expect(s.issues.length).toBe(before + 1)
    expect(s.issues.some((i) => i.title === 'Yeni deneme işi')).toBe(true)
  })

  it('başlıksız oluşturmaz', () => {
    at('/isler', <IssuesPage />)
    const before = useStore.getState().issues.length
    fireEvent.click(screen.getAllByRole('button', { name: /İş oluştur/ })[0])
    const dlg = screen.getByRole('dialog', { name: 'İş oluştur' })
    fireEvent.click(within(dlg).getByRole('button', { name: 'İş oluştur' }))
    expect(useStore.getState().issues.length).toBe(before)
    expect(within(dlg).getByText('Başlık gerekli.')).toBeTruthy()
  })
})

describe('Liste', () => {
  it('gruplama değişince bölümler değişir', () => {
    at('/isler', <IssuesPage />)
    expect(screen.getByRole('region', { name: 'Devam ediyor' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Görünüm' }))
    fireEvent.change(screen.getByRole('combobox', { name: 'Gruplama' }), { target: { value: 'priority' } })
    expect(screen.getByRole('region', { name: 'Acil' })).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Devam ediyor' })).toBeNull()
  })

  it('toplu seçimle öncelik güncellenir', () => {
    at('/isler', <IssuesPage />)
    fireEvent.click(screen.getByRole('checkbox', { name: 'SRI-48 seç' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'SRI-44 seç' }))
    const bar = screen.getByRole('region', { name: 'Toplu işlem' })
    expect(within(bar).getByText('2 seçili')).toBeTruthy()
    fireEvent.click(within(bar).getByRole('button', { name: /Toplu öncelik$/ }))
    fireEvent.click(screen.getByRole('option', { name: 'Acil' }))
    expect(issue('SRI-48').priority).toBe('urgent')
    expect(issue('SRI-44').priority).toBe('urgent')
  })

  it('toplu arşivle silmez, arşivler', () => {
    at('/isler', <IssuesPage />)
    fireEvent.click(screen.getByRole('checkbox', { name: 'SRI-48 seç' }))
    fireEvent.click(within(screen.getByRole('region', { name: 'Toplu işlem' })).getByRole('button', { name: 'Arşivle' }))
    expect(issue('SRI-48').archived).toBe(true)
    expect(screen.queryByRole('checkbox', { name: 'SRI-48 seç' })).toBeNull()
  })

  it('süzgeç ve sıralama adresten uygulanır', () => {
    useDisplay.setState({ group: 'none' })
    at('/isler?f.priority=urgent&s=name:asc', <IssuesPage />)
    const titles = screen.getAllByRole('button', { name: /önizle$/ }).map((b) => b.textContent ?? '')
    const expected = useStore.getState().issues.filter((i) => i.priority === 'urgent' && !i.archived).map((i) => i.title).sort((a, b) => a.localeCompare(b, 'tr', { numeric: true }))
    expect(expected.length).toBeGreaterThan(0)
    expect(titles).toEqual(expected)
  })

  it('plan sayfasından gelen ?module anahtarı süzgece dönüşür', () => {
    const m = useStore.getState().modules[0]
    useDisplay.setState({ group: 'none' })
    at(`/isler?module=${m.id}`, <IssuesPage />)
    const expected = useStore.getState().issues.filter((i) => (i.moduleIds ?? (i.moduleId ? [i.moduleId] : [])).includes(m.id) && !i.archived).length
    expect(screen.getAllByRole('button', { name: /önizle$/ })).toHaveLength(expected)
  })

  it('modül süzgeci herhangi birini eşler: ikinci modüldeki iş de listelenir', () => {
    const [m1, m2] = useStore.getState().modules.filter((m) => m.projectId === 'sr')
    useStore.getState().updateIssue('sri-44', { moduleIds: [m1.id, m2.id] })
    useDisplay.setState({ group: 'none' })
    at(`/isler?module=${m2.id}`, <IssuesPage />)
    expect(screen.getByRole('button', { name: /SRI-44 .*önizle/ })).toBeTruthy()
  })

  it('başlığa tıklayınca peek açılır', () => {
    at('/isler', <IssuesPage />)
    fireEvent.click(screen.getByRole('button', { name: /SRI-48 .*önizle/ }))
    const dlg = screen.getByRole('dialog', { name: 'SRI-48' })
    expect(within(dlg).getByRole('link', { name: /Tam sayfa/ }).getAttribute('href')).toBe('/isler/sri-48')
  })
})

describe('Müşteri görünümü', () => {
  it('yalnız customer görünürlüklü işler listelenir', () => {
    useStore.getState().setCustomerView(true)
    useDisplay.setState({ group: 'none' })
    at('/isler', <IssuesPage />)
    const n = useStore.getState().issues.filter((i) => i.visibility === 'customer' && !i.archived).length
    expect(screen.getAllByRole('button', { name: /önizle$/ })).toHaveLength(n)
  })
})

describe('Detay', () => {
  it('alt iş eklenir', () => {
    at('/isler/sri-48', <IssueDetailPage />, '/isler/:id')
    fireEvent.change(screen.getByLabelText('Alt iş başlığı'), { target: { value: 'Alt deneme' } })
    fireEvent.click(screen.getByRole('button', { name: 'Alt iş ekle' }))
    const sub = useStore.getState().issues.find((i) => i.title === 'Alt deneme')
    expect(sub?.parentId).toBe('sri-48')
    expect(screen.getByText('Alt deneme')).toBeTruthy()
  })

  it('yorum eklenir ve etkinlik süzgeci çalışır', () => {
    at('/isler/sri-48', <IssueDetailPage />, '/isler/:id')
    fireEvent.change(screen.getByLabelText('Yorum yaz'), { target: { value: 'deneme yorumu' } })
    fireEvent.click(screen.getByRole('button', { name: 'Yorum ekle' }))
    expect(issue('SRI-48').comments.some((c) => c.text === 'deneme yorumu')).toBe(true)
    fireEvent.click(screen.getByRole('radio', { name: 'Etkinlik' }))
    expect(screen.queryByText('deneme yorumu')).toBeNull()
  })

  it('modül seçici çoklu: seçim moduleIds kümesine eklenir, diğer modül silinmez, çipler hepsini gösterir', () => {
    const [m1, m2] = useStore.getState().modules.filter((m) => m.projectId === 'sr')
    useStore.getState().updateIssue('sri-48', { moduleIds: [m1.id] })
    at('/isler/sri-48', <IssueDetailPage />, '/isler/:id')
    fireEvent.click(screen.getByRole('button', { name: /Modül$/ }))
    const box1 = screen.getByRole('checkbox', { name: m1.name }) as HTMLInputElement
    const box2 = screen.getByRole('checkbox', { name: m2.name }) as HTMLInputElement
    expect(box1.checked).toBe(true)
    expect(box2.checked).toBe(false)
    fireEvent.click(box2)
    expect(issue('SRI-48').moduleIds).toEqual([m1.id, m2.id])
    expect(issue('SRI-48').moduleId).toBe(m1.id)
    fireEvent.click(screen.getByRole('checkbox', { name: m1.name }))
    expect(issue('SRI-48')).toMatchObject({ moduleId: m2.id, moduleIds: [m2.id] })
    expect(within(screen.getByRole('button', { name: /Modül$/ })).getByText(m2.name)).toBeTruthy()
  })

  it('olmayan iş bulunamadı gösterir', () => {
    at('/isler/yok', <IssueDetailPage />, '/isler/:id')
    expect(screen.getAllByText('İş bulunamadı').length).toBeGreaterThan(0)
  })
})

describe('Cycle ve Modül', () => {
  it('cycle kartları durum bölümleriyle gelir', () => {
    at('/isler/cycle', <CyclesPage />, '/isler/cycle')
    expect(screen.getByRole('region', { name: "Aktif cycle'lar" })).toBeTruthy()
    expect(screen.getByRole('region', { name: "Tamamlanan cycle'lar" })).toBeTruthy()
  })
  it('modül kartları ilerleme gösterir', () => {
    at('/isler/moduller', <ModulesPage />, '/isler/moduller')
    expect(screen.getAllByRole('progressbar').length).toBeGreaterThan(0)
  })
})

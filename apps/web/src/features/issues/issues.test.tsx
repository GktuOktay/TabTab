import { beforeEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { issueSortKey } from '@tabtab/domain'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { useStore } from '../../mocks/store'
import { useFlagStore } from '../../ui/flags'
import { IssuesPage } from './IssuesPage'
import { IssueDetailPage } from './IssueDetailPage'
import { CyclesPage } from './CyclesPage'
import { ModulesPage } from './ModulesPage'
import { DISPLAY_DEFAULT, useDisplay } from './hooks'
import { dropPatch } from './model'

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

describe('Kanban', () => {
  const card = (key: string) => document.querySelector<HTMLElement>(`[data-kb-card="${issue(key).id}"]`)!
  const col = (name: string) => screen.getByRole('region', { name })

  it('Taşı menüsü (klavye alternatifi) durumu değiştirir', () => {
    useDisplay.setState({ layout: 'kanban' })
    at('/isler', <IssuesPage />)
    fireEvent.click(screen.getByRole('button', { name: 'SRI-48 taşı' }))
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Tamam' }))
    expect(issue('SRI-48').status).toBe('done')
  })

  it('klavye sürükle-bırak: Boşluk kaldırır, sağ ok sütun değiştirir, Boşluk bırakır; duyuru yapılır', async () => {
    useDisplay.setState({ layout: 'kanban' })
    at('/isler', <IssuesPage />)
    expect(issue('SRI-48').status).toBe('doing')
    const c = card('SRI-48')
    c.focus()
    fireEvent.keyDown(c, { key: ' ' })
    expect(screen.getByTestId('kb-live').textContent).toContain('kaldırıldı')
    fireEvent.keyDown(c, { key: 'ArrowRight' })
    expect(screen.getByTestId('kb-live').textContent).toContain('İncelemede')
    fireEvent.keyDown(c, { key: ' ' })
    await waitFor(() => expect(issue('SRI-48').status).toBe('review'))
    await waitFor(() => expect(screen.getByTestId('kb-live').textContent).toContain('taşındı'))
  })

  it('klavye: Esc taşımayı iptal eder, durum değişmez', () => {
    useDisplay.setState({ layout: 'kanban' })
    at('/isler', <IssuesPage />)
    const c = card('SRI-48')
    fireEvent.keyDown(c, { key: ' ' })
    fireEvent.keyDown(c, { key: 'ArrowRight' })
    fireEvent.keyDown(c, { key: 'Escape' })
    expect(issue('SRI-48').status).toBe('doing')
    expect(screen.getByTestId('kb-live').textContent).toContain('iptal')
  })

  it('klavye ile sütun içi sıralama sortKey yazar', async () => {
    useDisplay.setState({ layout: 'kanban' })
    at('/isler', <IssuesPage />)
    const inCol = useStore.getState().issues.filter((i) => i.status === 'doing' && !i.archived)
    expect(inCol.length).toBeGreaterThan(1)
    const sorted = [...inCol].sort((a, b) => issueSortKey(a).localeCompare(issueSortKey(b)))
    const last = sorted[sorted.length - 1]!
    const c = document.querySelector<HTMLElement>(`[data-kb-card="${last.id}"]`)!
    fireEvent.keyDown(c, { key: ' ' })
    fireEvent.keyDown(c, { key: 'ArrowUp' })
    fireEvent.keyDown(c, { key: 'ArrowUp' })
    fireEvent.keyDown(c, { key: ' ' })
    await waitFor(() => expect(useStore.getState().issues.find((i) => i.id === last.id)!.sortKey).toBeTruthy())
    const after = [...useStore.getState().issues.filter((i) => i.status === 'doing' && !i.archived)].sort((a, b) => issueSortKey(a).localeCompare(issueSortKey(b)))
    expect(after.findIndex((i) => i.id === last.id)).toBe(Math.max(0, sorted.length - 3))
  })

  it('sütundaki + ile hızlı ekleme o sütunun durumunda iş oluşturur', async () => {
    useDisplay.setState({ layout: 'kanban' })
    at('/isler', <IssuesPage />)
    const before = useStore.getState().issues.length
    fireEvent.click(within(col('İncelemede')).getByRole('button', { name: /sütununa yeni iş/ }))
    const input = within(col('İncelemede')).getByLabelText('Yeni iş başlığı')
    fireEvent.change(input, { target: { value: 'Hızlı kart' } })
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => expect(useStore.getState().issues.length).toBe(before + 1))
    expect(useStore.getState().issues.find((i) => i.title === 'Hızlı kart')!.status).toBe('review')
  })

  it('WIP sınırı (sunucudaki durum alanı) aşılınca sütun kırmızı uyarı verir; sınırı kaldırınca uyarı gider', async () => {
    useDisplay.setState({ layout: 'kanban' })
    useStore.getState().setScope([issue('SRI-48').projectId])
    at('/isler', <IssuesPage />)
    fireEvent.click(await within(col('Devam ediyor')).findByRole('button', { name: /sütun menüsü/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'WIP sınırı belirle' }))
    const f = within(col('Devam ediyor')).getByLabelText('WIP sınırı')
    fireEvent.change(f, { target: { value: '1' } })
    fireEvent.submit(f.closest('form')!)
    await waitFor(() => expect(within(col('Devam ediyor')).getByRole('status').textContent).toContain('WIP sınırı aşıldı'))
    expect(col('Devam ediyor').className).toContain('wip-over')
    expect(useStore.getState().issueStates.find((x) => x.slug === 'doing' && x.projectId === issue('SRI-48').projectId)!.wipLimit).toBe(1)
    fireEvent.click(within(col('Devam ediyor')).getByRole('button', { name: /sütun menüsü/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'WIP sınırını kaldır' }))
    await waitFor(() => expect(col('Devam ediyor').className).not.toContain('wip-over'))
  })

  it('eski yerel WIP değeri bir kez durum alanına taşınır ve silinir', async () => {
    const projectId = issue('SRI-48').projectId
    localStorage.setItem('tabtab-kanban', JSON.stringify({ wip: { [`${projectId}:doing`]: 2, 'all:todo': 4 }, collapsed: {} }))
    useDisplay.setState({ layout: 'kanban' })
    useStore.getState().setScope([projectId])
    at('/isler', <IssuesPage />)
    await waitFor(() => expect(useStore.getState().issueStates.find((x) => x.slug === 'doing' && x.projectId === projectId)!.wipLimit).toBe(2))
    await waitFor(() => expect(JSON.parse(localStorage.getItem('tabtab-kanban')!)).not.toHaveProperty('wip'))
    expect(useStore.getState().issueStates.filter((x) => x.slug === 'todo').every((x) => !x.wipLimit)).toBe(true)
  })

  it('karta tıklayınca yan panel açılır ve Esc kapatır', () => {
    useDisplay.setState({ layout: 'kanban' })
    at('/isler', <IssuesPage />)
    fireEvent.click(card('SRI-48').querySelector('.kb-card-title')!)
    expect(screen.getByRole('dialog', { name: 'SRI-48' })).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'SRI-48' })).toBeNull()
  })

  it('başka projeye taşıma reddedilir (dropPatch), kart yerinde kalır', () => {
    const t = issue('SRI-48')
    const other = useStore.getState().projects.find((p) => p.id !== t.projectId)!
    const ctx = { states: useStore.getState().issueStates, labels: [], cycles: [], modules: [], agents: [], projects: useStore.getState().projects, multi: true }
    const d = dropPatch('project', other.id, t, ctx)
    expect(d.ok).toBe(false)
    expect(issue('SRI-48').projectId).toBe(t.projectId)
  })

  it('adres ?v=pano eski bağlantısı Kanban açar', () => {
    at('/isler?v=pano', <IssuesPage />)
    expect(document.querySelector('.kb')).toBeTruthy()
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
    fireEvent.click(screen.getByRole('radio', { name: 'Geçmiş' }))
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

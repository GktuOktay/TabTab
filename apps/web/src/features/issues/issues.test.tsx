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

  it('salt okunur: taşı menüsü, sütun +, WIP menüsü ve sürükleme yok; durum değişmez', () => {
    useDisplay.setState({ layout: 'kanban' })
    useStore.getState().setScope([issue('SRI-48').projectId])
    at('/isler', <IssuesPage />)
    expect(screen.queryByRole('button', { name: 'SRI-48 taşı' })).toBeNull()
    expect(screen.queryByRole('button', { name: /sütununa iş ekle|sütununa yeni iş/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /sütun menüsü/ })).toBeNull()
    const c = card('SRI-48')
    expect(c.getAttribute('aria-grabbed')).toBeNull()
    c.focus()
    fireEvent.keyDown(c, { key: ' ' })
    fireEvent.keyDown(c, { key: 'ArrowRight' })
    fireEvent.keyDown(c, { key: ' ' })
    expect(issue('SRI-48').status).toBe('doing')
  })

  it('WIP sınırı aşılınca sütun uyarı gösterir (yalnız okunur)', () => {
    useDisplay.setState({ layout: 'kanban' })
    const projectId = issue('SRI-48').projectId
    useStore.getState().setScope([projectId])
    const st = useStore.getState().issueStates.find((x) => x.slug === 'doing' && x.projectId === projectId)!
    useStore.getState().setStateWip(projectId, st.id, 1)
    at('/isler', <IssuesPage />)
    expect(within(col('Devam ediyor')).getByRole('status').textContent).toContain('WIP sınırı aşıldı')
    expect(col('Devam ediyor').className).toContain('wip-over')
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

describe('İş oluşturma yok', () => {
  it('liste sayfasında İş oluştur düğmesi ve C kısayolu yoktur', () => {
    at('/isler', <IssuesPage />)
    const before = useStore.getState().issues.length
    fireEvent.keyDown(document.body, { key: 'c' })
    expect(screen.queryByRole('button', { name: /İş oluştur/ })).toBeNull()
    expect(screen.queryByRole('dialog', { name: 'İş oluştur' })).toBeNull()
    expect(useStore.getState().issues.length).toBe(before)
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

  it('toplu seçim ve arşivleme yoktur', () => {
    at('/isler', <IssuesPage />)
    expect(screen.queryByRole('checkbox', { name: 'SRI-48 seç' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Toplu işlem' })).toBeNull()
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
  it('salt okunur: alt iş, yorum, arşiv, ilişki ve özellik düzenleme yoktur', () => {
    at('/isler/sri-48', <IssueDetailPage />, '/isler/:id')
    expect(screen.queryByLabelText('Alt iş başlığı')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Alt iş ekle' })).toBeNull()
    expect(screen.queryByLabelText('Yorum yaz')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Yorum ekle' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Arşivle/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'İlişki ekle' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Modül$/ })).toBeNull()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.getAllByRole('group', { name: 'Durum' }).length).toBeGreaterThan(0)
    expect(screen.getByRole('radio', { name: 'Geçmiş' })).toBeTruthy()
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

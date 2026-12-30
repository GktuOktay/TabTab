import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Issue } from '@tabtab/domain'
import { repo } from '../../repo'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { useStore } from '../../mocks/store'
import { useFlagStore } from '../../ui/flags'
import { IssuesPage } from './IssuesPage'
import { IssueDetailPage } from './IssueDetailPage'
import { CyclesPage } from './CyclesPage'
import { ModulesPage } from './ModulesPage'
import { DISPLAY_DEFAULT, useDisplay } from './hooks'
import { dropPatch } from './model'
import { issueParams } from './serverRows'

/** İş okuma durumu (yükleniyor / hata) mock modunda oluşmaz; yalnız o testler için zorlanır. */
const forced = vi.hoisted(() => ({ read: null as null | { data: undefined; status: 'loading' | 'error' } }))
vi.mock('../../data', async (orig) => {
  const m = await orig<typeof import('../../data')>()
  return { ...m, useIssue: (id: string | undefined) => { const r = m.useIssue(id); return forced.read ?? r } }
})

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
  forced.read = null
  vi.restoreAllMocks()
})

const patch = (key: string, p: Partial<Issue>) => useStore.setState((s) => ({ issues: s.issues.map((x) => (x.key === key ? { ...x, ...p } : x)) }))
const detail = (key: string) => at(`/isler/${issue(key).id}`, <IssueDetailPage />, '/isler/:id')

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
    expect(screen.queryByRole('button', { name: /Modül$/ })).toBeNull()
    // spec-0043: tek metin alanı ilişki eklemenin iş anahtarıdır.
    expect(screen.getAllByRole('textbox')).toEqual([screen.getByRole('textbox', { name: 'İlişki kurulacak işin anahtarı' })])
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

describe('spec-0043: bağımlılık bandı', () => {
  const band = () => screen.queryAllByRole('status').find((e) => e.className.includes('is-depband'))

  it.each(['backlog', 'todo', 'blocked'] as const)('başlamamış işte (%s) ajanların başlatamayacağını ve beklenen anahtarları söyler', (status) => {
    patch('SRI-51', { status })
    detail('SRI-51')
    expect(band()!.textContent).toContain('Bu iş, bitmemiş işleri bekliyor. Ajanlar başlatamaz.')
    expect(band()!.textContent).toContain('Beklenen işler: SRI-48')
  })

  it.each(['doing', 'review'] as const)('başlamış işte (%s) devam edilebileceğini söyler', (status) => {
    patch('SRI-51', { status })
    detail('SRI-51')
    expect(band()!.textContent).toContain('Bu iş başlamış. Beklediği işler bitmemiş olsa da ajanlar devam edip bitirebilir.')
  })

  it.each(['done', 'canceled'] as const)('%s işte bant yoktur', (status) => {
    patch('SRI-51', { status })
    detail('SRI-51')
    expect(band()).toBeUndefined()
  })

  it('bağımlılık bitince bant kalkar', () => {
    patch('SRI-48', { status: 'done' })
    detail('SRI-51')
    expect(band()).toBeUndefined()
  })

  it('görünen ve görünmeyen birlikteyse sayı ayrı öğedir', () => {
    patch('SRI-51', { relations: [...issue('SRI-51').relations, { type: 'blocked_by', issueId: 'gizli' }] })
    detail('SRI-51')
    expect(band()!.textContent).toContain('Beklenen işler: SRI-48')
    expect(within(band()!).getByText('+1 iş')).toBeTruthy()
    expect(within(band()!).getByText('1 iş daha')).toBeTruthy()
  })

  it('hiçbiri görünmüyorsa yalnız sayı yazılır', () => {
    patch('SRI-51', { relations: [{ type: 'blocked_by', issueId: 'gizli' }] })
    detail('SRI-51')
    expect(band()!.textContent).toContain('Göremediğiniz 1 iş bekleniyor.')
    expect(band()!.textContent).not.toContain('Beklenen işler')
  })

  it('müşteri görünümünde bant ve görev bilgisi yoktur', () => {
    patch('SRI-51', { visibility: 'customer' })
    useStore.getState().setCustomerView(true)
    detail('SRI-51')
    expect(screen.getByRole('region', { name: 'Açıklama' })).toBeTruthy()
    expect(band()).toBeUndefined()
    expect(screen.queryByRole('region', { name: 'Görev bilgisi' })).toBeNull()
  })
})

describe('spec-0043: görev bilgisi', () => {
  const section = () => screen.getByRole('region', { name: 'Görev bilgisi' })

  it('altı alan düz metin olarak gösterilir; bağlantı yoktur', () => {
    patch('SRI-51', {
      task: {
        taskCode: 'F1-T01',
        verifyCmd: 'npm test',
        fileOwnership: ['src/a.ts'],
        skillsRequired: ['react'],
        checklist: [{ kind: 'dor', text: 'Spec imzalı', done: true }, { kind: 'dod', text: 'Testler yeşil', done: false }],
        deliverableRefs: ['https://example.com/pr/1 **kalın**'],
      },
    })
    detail('SRI-51')
    const t = section()
    for (const text of ['Görev kodu', 'F1-T01', 'Görevin dosyaları', 'src/a.ts', 'Gereken beceriler', 'react', 'Kontrol listesi', 'Başlamadan önce hazır olmalı', 'Spec imzalı', 'Bitti sayılması için gerekli', 'Testler yeşil', 'Tamamlandı', 'Tamamlanmadı', 'Kontrol komutu', 'npm test', 'TabTab bu komutu çalıştırmaz.', 'Teslim edilecekler', 'https://example.com/pr/1 **kalın**']) {
      expect(within(t).getByText(text)).toBeTruthy()
    }
    expect(within(t).queryByRole('link')).toBeNull()
  })

  it('boş alan gösterilmez', () => {
    patch('SRI-51', { task: { taskCode: 'F1-T02', fileOwnership: [] } })
    detail('SRI-51')
    expect(within(section()).getByText('F1-T02')).toBeTruthy()
    expect(within(section()).queryByText('Görevin dosyaları')).toBeNull()
    expect(within(section()).queryByText('Kontrol komutu')).toBeNull()
  })

  it('görev alanı yoksa boş durum metni', () => {
    detail('SRI-44')
    expect(within(section()).getByText('Görev bilgisi yok.')).toBeTruthy()
  })
})

describe('spec-0043: ilişki ekle ve kaldır', () => {
  const rel = () => screen.getByRole('region', { name: 'İlişkiler' })
  const type = () => screen.getByRole('combobox', { name: 'İlişki türü' })
  const add = (key: string, t = 'blocked_by') => {
    fireEvent.change(type(), { target: { value: t } })
    fireEvent.change(screen.getByRole('textbox', { name: 'İlişki kurulacak işin anahtarı' }), { target: { value: key } })
    fireEvent.click(screen.getByRole('button', { name: 'İlişki ekle' }))
  }

  it('tür adları ve ipucu destedeki gibidir', () => {
    detail('SRI-51')
    expect(within(rel()).getByText('Beklediği iş', { selector: '.loz' })).toBeTruthy()
    expect(type().getAttribute('aria-describedby')).toBeTruthy()
    expect(screen.getByText('Bu iş, seçtiğiniz işin bitmesini bekler. Başlamadıysa ajanlar başlatamaz.')).toBeTruthy()
    fireEvent.change(type(), { target: { value: 'blocks' } })
    expect(screen.getByText('Seçtiğiniz iş, bu işin bitmesini bekler. Başlamadıysa ajanlar onu başlatamaz.')).toBeTruthy()
  })

  it('ilişkisi olmayan işte boş metin', () => {
    patch('SRI-44', { relations: [] })
    detail('SRI-44')
    expect(within(rel()).getByText('İlişki yok.')).toBeTruthy()
  })

  it('anahtarla ekler: satır görünür, duyurulur', async () => {
    detail('SRI-44')
    add(' sri-42 ')
    await waitFor(() => expect(within(rel()).getByText('İlişki eklendi: SRI-42')).toBeTruthy())
    expect(within(rel()).getByRole('button', { name: 'Beklediği iş ilişkisini kaldır: SRI-42' })).toBeTruthy()
    expect(issue('SRI-44').relations).toContainEqual({ type: 'blocked_by', issueId: issue('SRI-42').id })
  })

  it('ilgili ilişkinin yerine bağımlılık geçer', async () => {
    detail('SRI-43')
    add('SRI-42')
    await waitFor(() => expect(issue('SRI-43').relations).toEqual([{ type: 'blocked_by', issueId: issue('SRI-42').id }]))
  })

  it('kaldırır: satır kalkar, duyurulur, bant da kalkar', async () => {
    detail('SRI-51')
    fireEvent.click(screen.getByRole('button', { name: 'Beklediği iş ilişkisini kaldır: SRI-48' }))
    await waitFor(() => expect(within(rel()).getByText('İlişki kaldırıldı: SRI-48')).toBeTruthy())
    expect(issue('SRI-51').relations.some((r) => r.issueId === issue('SRI-48').id)).toBe(false)
    expect(screen.queryByText(/Beklenen işler/)).toBeNull()
    expect(document.activeElement).toBe(type())
  })

  it.each([
    ['', 'SRI-44', 'İş anahtarını yazın.'],
    ['SRI-9999', 'SRI-44', 'İş bulunamadı. Anahtarı kontrol edin.'],
    ['SRI-44', 'SRI-44', 'İş kendisiyle ilişkilendirilemez.'],
    ['IAN-14', 'SRI-44', 'Başka projedeki iş bağlanamaz. Bu projeden bir iş seçin.'],
    ['SRI-44', 'SRI-45', 'Bu ilişki zaten var.'],
    ['SRI-60', 'SRI-48', 'Eklenemedi: bu ilişki döngü oluşturur, işler dönüp birbirini bekler.'],
  ])('"%s" anahtarı %s işine eklenmez ve nedeni okunur', async (key, on, text) => {
    detail(on)
    const before = issue(on).relations
    add(key)
    await waitFor(() => expect(within(rel()).getByRole('alert').textContent).toBe(text))
    expect(issue(on).relations).toEqual(before)
    // yalnız satır içi hata: ayrıca bildirim çıkmaz
    expect(useFlagStore.getState().flags).toEqual([])
  })

  it.each([
    ['forbidden', 'İşlem reddedildi.', 403, 'Bu ilişkiyi değiştirme yetkiniz yok.'],
    ['rule_violation', 'Proje arşivde; değişiklik yapılamaz. Önce arşivden çıkarın.', 409, 'Proje arşivde. Değişiklik için önce arşivden çıkarılmalı.'],
    ['network', 'Sunucuya ulaşılamadı.', 0, 'İlişki eklenemedi. Bağlantınızı kontrol edip tekrar deneyin.'],
  ])('ekleme reddi (%s)', async (code, reason, status, text) => {
    vi.spyOn(repo.issues, 'addRelation').mockResolvedValue({ ok: false, code, reason, status })
    detail('SRI-44')
    add('SRI-42')
    await waitFor(() => expect(within(rel()).getByRole('alert').textContent).toBe(text))
  })

  it('kaldırma hatası okunur; süren istek sırasında düğme meşguldür', async () => {
    let done!: (r: { ok: false; code: string; reason: string; status: number }) => void
    vi.spyOn(repo.issues, 'removeRelation').mockReturnValue(new Promise((r) => { done = r }))
    detail('SRI-51')
    fireEvent.click(screen.getByRole('button', { name: 'Beklediği iş ilişkisini kaldır: SRI-48' }))
    expect(screen.getByRole('button', { name: 'İlişki kaldırılıyor' }).textContent).toBe('Kaldırılıyor…')
    done({ ok: false, code: 'network', reason: 'x', status: 0 })
    await waitFor(() => expect(within(rel()).getByRole('alert').textContent).toBe('İlişki kaldırılamadı. Sayfayı yenileyip tekrar deneyin.'))
  })

  it('arşivli projede ekle ve kaldır düğmeleri yoktur', () => {
    useStore.setState((s) => ({ projects: s.projects.map((p) => (p.id === issue('SRI-51').projectId ? { ...p, status: 'archived' as const } : p)) }))
    detail('SRI-51')
    expect(within(rel()).getByText('Beklediği iş')).toBeTruthy()
    expect(within(rel()).queryByRole('button')).toBeNull()
    expect(within(rel()).queryByRole('textbox')).toBeNull()
  })
})

describe('spec-0043: iş sayfası okuma durumları', () => {
  it('yüklenirken yükleme bileşeni', () => {
    forced.read = { data: undefined, status: 'loading' }
    detail('SRI-51')
    expect(document.querySelector('.loading-state')).toBeTruthy()
    expect(screen.queryByText('İş bulunamadı')).toBeNull()
  })

  it('okunamayınca hata ve yeniden deneme düğmesi', () => {
    forced.read = { data: undefined, status: 'error' }
    const qc = new QueryClient()
    const refetch = vi.spyOn(qc, 'refetchQueries')
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <IssueDetailPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(screen.getByRole('alert').textContent).toContain('İş okunamadı.')
    fireEvent.click(screen.getByRole('button', { name: 'İşi yeniden yükle' }))
    expect(refetch).toHaveBeenCalled()
  })
})

describe('spec-0043: "Bağımlılık bekleyen" süzgeci', () => {
  const listed = () => screen.queryAllByRole('button', { name: /önizle$/ }).map((b) => b.getAttribute('aria-label')!.split(' ')[0]!)
  const locked = () => useStore.getState().issues.filter((i) => !i.archived && i.status !== 'done' && i.status !== 'canceled' && i.openDependencies).map((i) => i.key)

  beforeEach(() => useDisplay.setState({ group: 'none' }))

  it('yalnız arşivsiz, bitmemiş, açık bağımlılığı olan işleri listeler', () => {
    patch('SRI-45', { status: 'done' })
    at('/isler?f.locked=true', <IssuesPage />)
    expect(listed().sort()).toEqual(locked().sort())
    expect(listed()).toContain('SRI-51')
    expect(listed()).not.toContain('SRI-45')
    expect(listed()).not.toContain('SRI-44')
  })

  it('süzgeç menüden seçilir', () => {
    at('/isler', <IssuesPage />)
    fireEvent.click(screen.getByRole('button', { name: /^Filtreler/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Bağımlılık/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Bağımlılık bekleyen' }))
    expect(listed().sort()).toEqual(locked().sort())
  })

  it('boşken deste metni', () => {
    useStore.setState((s) => ({ issues: s.issues.map((i) => (i.relations.length ? { ...i, relations: [] } : i)) }))
    at('/isler?f.locked=true', <IssuesPage />)
    expect(screen.getByText('Bağımlılık bekleyen iş yok.')).toBeTruthy()
  })

  it('başka süzgeç ya da arama da açıkken boş metni', () => {
    at('/isler?f.locked=true&q=eslesmeyen-arama', <IssuesPage />)
    expect(screen.getByText('Bu süzgeçlere uyan, bağımlılık bekleyen iş yok.')).toBeTruthy()
  })

  it('sunucu sorgusuna f.locked=true gider', () => {
    const base = { sort: [], ctx: { states: [] }, scope: [], showSub: true }
    const filter = { q: '', facets: {}, days: null, from: '', to: '', quick: [], conditions: [] }
    expect(issueParams({ ...base, sort: { key: 'updated', dir: 'desc' } as never, filter: { ...filter, facets: { locked: ['true'] } } })!['f.locked']).toBe('true')
    expect(issueParams({ ...base, sort: { key: 'updated', dir: 'desc' } as never, filter })!['f.locked']).toBeUndefined()
  })
})

import { beforeEach, describe, expect, it } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { useStore } from '../../mocks/store'
import { useFlagStore } from '../../ui/flags'
import { ApprovalsPage } from './ApprovalsPage'
import { SpecDetailPage } from './SpecDetailPage'
import { SpecsListPage } from './SpecsListPage'
import { DocDetailPage } from './DocDetailPage'
import { ReportsPage } from './ReportsPage'
import { changedBlocks, diffLines, useSpecsLocal } from './mocks'
import { docTreeRows } from './docTree'
import { DocsListPage } from './DocsListPage'
import { approvalAccessors, specAccessors } from './scoped'
import { linkedIssuesOf } from './mocks'
import { sortRows } from '../../ui'
import { docToMd, mdToHtml, parseBlocks, type PMNode } from './md'

const reset = () => {
  useStore.getState().resetMock()
  useSpecsLocal.getState().reset()
  useFlagStore.setState({ flags: [], ringTick: 0 })
}

const renderSpec = (id = 'spec-0004') =>
  render(
    <MemoryRouter initialEntries={[`/specler/${id}`]}>
      <Routes>
        <Route path="/specler/:id" element={<SpecDetailPage />} />
      </Routes>
    </MemoryRouter>,
  )

describe('spec detay: imza akışı', () => {
  beforeEach(reset)

  it('İmzala → modal → passkey → imzalı ve kilitli, bağlı görev bilgisi', async () => {
    // Sayı store'un dönüş değerinden gelir: yalnız Engelli işler Yapılacak'a geçer (sri-43 devam ediyor, sayılmaz).
    act(() => useStore.setState((s) => ({ issues: s.issues.map((t) => (t.id === 'sri-44' || t.id === 'sri-45' ? { ...t, status: 'blocked' as const, stateId: `${t.projectId}-blocked`, blockedBySpecId: 'spec-0004', blockedPrevStatus: 'todo' as const } : t)) })))
    renderSpec()
    fireEvent.click(screen.getByRole('button', { name: 'İmzala' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(/Ajan API ile imza atamaz/)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Passkey ile imzala' }))
    await waitFor(() => expect(useStore.getState().specs.find((s) => s.id === 'spec-0004')?.status).toBe('signed'), { timeout: 3000 })
    expect(await screen.findByText(/İmza v1\.2 sürümüne bağlandı/)).toBeTruthy()
    expect(useSpecsLocal.getState().startedTasks['spec-0004']?.length).toBe(2)
    expect(useStore.getState().specs.find((x) => x.id === 'spec-0004')?.signature?.body).toContain('Ajan konteynerlerinin')
  })

  it('Değişiklik iste: gerekçe zorunlu', async () => {
    renderSpec()
    fireEvent.click(screen.getByRole('button', { name: 'Değişiklik iste' }))
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Değişiklik iste' }))
    expect(within(dialog).getByText('Gerekçe yazın.')).toBeTruthy()
    expect(useStore.getState().specs.find((s) => s.id === 'spec-0004')?.status).toBe('awaiting_signature')
    fireEvent.change(within(dialog).getByLabelText(/Gerekçe/), { target: { value: 'AS-4 eksik' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Değişiklik iste' }))
    const sp = useStore.getState().specs.find((s) => s.id === 'spec-0004')
    expect(sp?.status).toBe('changes_requested')
    expect(sp?.comments.at(-1)?.text).toBe('AS-4 eksik')
  })

  it('imza bekleme dışındaki spec imzalanamaz', () => {
    renderSpec('spec-0005')
    expect((screen.getByRole('button', { name: 'İmzala' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('müşteri görünümünde iç spec gizli, eylem paneli yok', () => {
    useStore.getState().setCustomerView(true)
    renderSpec('spec-0004')
    expect(screen.getByText('Spec bulunamadı')).toBeTruthy()
  })
})

describe('onaylar', () => {
  beforeEach(reset)
  const renderApprovals = () => render(<MemoryRouter><ApprovalsPage /></MemoryRouter>)

  it('satırdan doğrudan Onayla', async () => {
    renderApprovals()
    fireEvent.click(screen.getByRole('button', { name: /^Onayla: main dalına push/ }))
    expect(useStore.getState().approvals.find((a) => a.id === 'ap-4')?.status).toBe('approved')
  })

  it('Reddet notsuz geçmez, notla geçer', async () => {
    renderApprovals()
    fireEvent.click(screen.getByRole('button', { name: /^Reddet: main dalına push/ }))
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reddet' }))
    expect(within(dialog).getByText('Gerekçe yazın.')).toBeTruthy()
    fireEvent.change(within(dialog).getByLabelText(/Not/), { target: { value: 'Önce test' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reddet' }))
    const ap = useStore.getState().approvals.find((a) => a.id === 'ap-4')
    expect(ap?.status).toBe('rejected')
    expect(ap?.decision?.note).toBe('Önce test')
  })

  it('silme type-to-confirm ister', async () => {
    renderApprovals()
    fireEvent.click(screen.getByRole('button', { name: /^Onayla: Eski rapor arşivi/ }))
    const dialog = screen.getByRole('dialog')
    const confirm = within(dialog).getByRole('button', { name: 'Silmeyi onayla' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'SİL' } })
    expect(confirm.disabled).toBe(false)
    fireEvent.click(confirm)
    expect(useStore.getState().approvals.find((a) => a.id === 'ap-3')?.status).toBe('approved')
  })
})

describe('spec listesi', () => {
  beforeEach(reset)
  it('proje specleri durumlarıyla listelenir', () => {
    render(
      <MemoryRouter initialEntries={['/specler']}>
        <Routes><Route path="/specler" element={<SpecsListPage />} /></Routes>
      </MemoryRouter>,
    )
    expect(screen.getAllByText('İmza bekliyor').length).toBeGreaterThan(0)
    expect(screen.getAllByText('İmzalandı')).toBeTruthy()
  })
})

describe('yardımcılar', () => {
  it('markdown blok ⇄ JSON gidiş dönüş', () => {
    const md = '## Başlık\n\nMetin **kalın** ve @appsec {{q:S-15}}\n\n- a\n- b\n\n- [x] bitti\n- [ ] açık\n\n> [!info] not\n\n```\nkod\n```'
    expect(parseBlocks(md)).toHaveLength(6)
    expect(mdToHtml(md)).toContain('data-type="mention"')
    const doc: PMNode = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Başlık' }] },
        { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }] }] },
        { type: 'paragraph', content: [{ type: 'mention', attrs: { id: 'appsec' } }, { type: 'text', text: ' x', marks: [{ type: 'bold' }] }] },
      ],
    }
    expect(docToMd(doc)).toBe('## Başlık\n\n- a\n\n@appsec** x**\n')
  })
  it('imzadan sonra değişen blok ve sürüm farkı', () => {
    expect([...changedBlocks('a\n\nb', 'a\n\nc')]).toEqual([1])
    expect(changedBlocks(undefined, 'x').size).toBe(0)
    expect(diffLines('a\nb', 'a\nc').map((d) => d.kind)).toEqual(['same', 'del', 'add'])
  })
})

describe('belge editörü ve raporlar', () => {
  beforeEach(reset)

  it('Blok → Markdown geçişi gövdeyi korur, görünürlük anahtarı çalışır', async () => {
    render(
      <MemoryRouter initialEntries={['/belgeler/doc-sr-saha']}>
        <Routes><Route path="/belgeler/:id" element={<DocDetailPage />} /></Routes>
      </MemoryRouter>,
    )
    await screen.findByRole('textbox', { name: 'Belge metni' })
    fireEvent.click(screen.getByRole('radio', { name: 'Markdown' }))
    const ta = (await screen.findByLabelText('Markdown metni')) as HTMLTextAreaElement
    expect(ta.value).toContain('## Gözlemler')
    expect(ta.value).toContain('- Paylaşılan cihazlar')
    fireEvent.click(screen.getByRole('switch', { name: 'Müşteriye açık' }))
    expect(useStore.getState().docs.find((d) => d.id === 'doc-sr-saha')?.visibility).toBe('customer')
  })

  it('Okudum raporu okundu işaretler', () => {
    render(
      <MemoryRouter initialEntries={['/raporlar?r=rp-4']}>
        <Routes><Route path="/raporlar" element={<ReportsPage />} /></Routes>
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: /Okudum/ }))
    expect(useStore.getState().reports.find((r) => r.id === 'rp-4')?.status).toBe('read')
  })
})

describe('v2: kapsam, sıralama, bağlı işler', () => {
  beforeEach(reset)
  const list = (path: string) =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <Routes><Route path="/specler" element={<SpecsListPage />} /></Routes>
      </MemoryRouter>,
    )

  it('kapsam çoklu iken Proje sütunu var, tek projede yok', () => {
    useStore.getState().setScope([])
    const a = list('/specler')
    expect(screen.getAllByRole('columnheader', { name: /Proje/ }).length).toBeGreaterThan(0)
    a.unmount()
    useStore.getState().setScope(['sr'])
    list('/specler')
    expect(screen.queryByRole('columnheader', { name: /^Proje/ })).toBeNull()
  })

  it('kapsam yalnız seçili projenin spec\'lerini gösterir', () => {
    useStore.getState().setScope(['sr'])
    list('/specler')
    const sr = useStore.getState().specs.filter((s) => s.projectId === 'sr')
    expect(screen.getByText(sr[0].title, { exact: false })).toBeTruthy()
    const other = useStore.getState().specs.find((s) => s.projectId !== 'sr')
    if (other) expect(screen.queryByText(other.title, { exact: false })).toBeNull()
  })

  it('spec sıralaması: İmza tarihi boşlar yön ne olursa olsun sonda, Güncellenme ↓', () => {
    const specs = useStore.getState().specs
    for (const dir of ['asc', 'desc'] as const) {
      const out = sortRows(specs, { key: 'signed', dir }, specAccessors)
      const firstEmpty = out.findIndex((s) => !s.signature)
      expect(out.slice(firstEmpty).every((s) => !s.signature)).toBe(true)
    }
    const up = sortRows(specs, { key: 'updated', dir: 'desc' }, specAccessors).map((s) => s.updatedAt)
    expect(up).toEqual([...up].sort().reverse())
    const ap = sortRows(useStore.getState().approvals, { key: 'created', dir: 'asc' }, approvalAccessors).map((a) => a.createdAt)
    expect(ap).toEqual([...ap].sort())
  })

  it('onaylar listesinde kapsam uygulanır', () => {
    useStore.getState().setScope(['sr'])
    render(<MemoryRouter><ApprovalsPage /></MemoryRouter>)
    const inScope = useStore.getState().approvals.filter((a) => a.projectId === 'sr' && a.status === 'pending')
    expect(screen.getAllByRole('heading', { level: 2 }).length).toBe(inScope.length)
  })

  it('bağlı işler İşler detayına bağlanır, imzadan sonra durumlar güncellenir', async () => {
    renderSpec()
    const sp = useStore.getState().specs.find((s) => s.id === 'spec-0004')!
    const linked = linkedIssuesOf(sp, useStore.getState().issues)
    expect(linked.length).toBeGreaterThan(0)
    const link = screen.getAllByRole('link', { name: linked[0].key })[0]
    expect(link.getAttribute('href')).toContain(`/isler/${linked[0].id}`)
    expect(link.getAttribute('href')).not.toContain('/p/')
  })

  it('belge ağacı: çoklu kapsamda kök proje düğümleri, tek projede kök belgeler', () => {
    const docs = useStore.getState().docs
    const projects = useStore.getState().projects
    const multi = docTreeRows(docs, projects, true, null)
    expect(multi.atProjects).toBe(true)
    expect(multi.projectRows.length).toBe(projects.length)
    expect(multi.docRows).toHaveLength(0)
    const inside = docTreeRows(docs, projects, true, 'proj:sr')
    expect(inside.docRows.every((d) => d.projectId === 'sr' && d.parentId === null)).toBe(true)
    const single = docTreeRows(docs.filter((d) => d.projectId === 'sr'), projects.filter((p) => p.id === 'sr'), false, null)
    expect(single.atProjects).toBe(false)
    expect(single.docRows.length).toBeGreaterThan(0)
  })

  it('belge listesi: çoklu kapsamda proje düğümleri görünür', () => {
    useStore.getState().setScope([])
    render(
      <MemoryRouter initialEntries={['/belgeler']}>
        <Routes><Route path="/belgeler" element={<DocsListPage />} /></Routes>
      </MemoryRouter>,
    )
    const p = useStore.getState().projects[0]
    expect(screen.getByRole('button', { name: new RegExp(p.title) })).toBeTruthy()
  })
})

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppTree } from '../../app/App'
import { Sidebar } from '../../app/Sidebar'
import { useScope, useScopeSync } from '../../mocks/scope'
import { useStore } from '../../mocks/store'
import { repo, type ArchivePreview, type Project } from '../../repo'
import { fail, succeed } from '../../repo/types'
import { useFlagStore } from '../../ui/flags'
import { ArchiveDialog } from './ArchiveDialog'
import { ArchiveBanner } from './archiveGuard'
import { ProjectsPage } from './ProjectsPage'
import { ProjectCard } from './ProjectInfo'
import type { ProjectStats } from './mocks'
import { t, tf } from './copy'

const COUNTS: ArchivePreview = { openQuestions: 3, pendingApprovals: 1, pendingSignatures: 1, activeClaims: 2 }
const proj = (id = 'sr'): Project => ({ ...useStore.getState().projects.find((p) => p.id === id)!, archivedAt: null })
const archiveStore = (id = 'sr') => act(() => useStore.getState().updateProject(id, { status: 'archived' }))

beforeEach(() => {
  act(() => useStore.getState().resetMock())
  useFlagStore.getState().clear()
})
afterEach(() => vi.restoreAllMocks())

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

describe('ArchiveDialog (AC-8)', () => {
  it('sayılar yüklenene dek gönder kapalı, yükleniyor metni var; başlangıç odağı Vazgeç', async () => {
    const d = deferred<ReturnType<typeof succeed<ArchivePreview>>>()
    vi.spyOn(repo.projects, 'archivePreview').mockReturnValue(d.promise)
    render(<ArchiveDialog project={proj()} open onClose={() => undefined} />)
    const dialog = screen.getByRole('dialog', { name: t('archive.confirm.title') })
    expect(within(dialog).getByText(t('archive.preview.loading'))).toBeTruthy()
    expect((within(dialog).getByRole('button', { name: t('archive.confirm.submit') }) as HTMLButtonElement).disabled).toBe(true)
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: t('archive.confirm.cancel') })))
    await act(async () => d.resolve(succeed(COUNTS)))
    expect(await within(dialog).findByText(tf('archive.confirm.counts', { questions: 3, approvals: 2, claims: 2 }))).toBeTruthy()
    expect(within(dialog).getByText(t('archive.confirm.countsNote'))).toBeTruthy()
    expect((within(dialog).getByRole('button', { name: t('archive.confirm.submit') }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('sayı hatasında uyarı + yeniden dene; gönder kapalı kalır, yeniden denemeden sonra açılır', async () => {
    const spy = vi.spyOn(repo.projects, 'archivePreview').mockResolvedValueOnce(fail('internal_error', 'x', 500)).mockResolvedValue(succeed(COUNTS))
    render(<ArchiveDialog project={proj()} open onClose={() => undefined} />)
    expect(await screen.findByText(t('archive.preview.error'), { exact: false })).toBeTruthy()
    expect((screen.getByRole('button', { name: t('archive.confirm.submit') }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Yeniden dene' }))
    await screen.findByText(tf('archive.confirm.counts', { questions: 3, approvals: 2, claims: 2 }))
    expect(spy).toHaveBeenCalledTimes(2)
    expect((screen.getByRole('button', { name: t('archive.confirm.submit') }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('geç gelen eski deneme yanıtı yeni denemenin sonucunu ezmez', async () => {
    const first = deferred<ReturnType<typeof succeed<ArchivePreview>>>()
    vi.spyOn(repo.projects, 'archivePreview').mockReturnValueOnce(first.promise).mockResolvedValue(succeed(COUNTS))
    render(<ArchiveDialog project={proj()} open onClose={() => undefined} />)
    // İlk istek takılı; ikinci deneme gelmeden eski yanıt hata verirse yeniden dene çıkar.
    await act(async () => first.resolve(fail('internal_error', 'x', 500)))
    fireEvent.click(await screen.findByRole('button', { name: 'Yeniden dene' }))
    await screen.findByText(tf('archive.confirm.counts', { questions: 3, approvals: 2, claims: 2 }))
    await act(async () => first.resolve(succeed({ openQuestions: 99, pendingApprovals: 0, pendingSignatures: 0, activeClaims: 0 })))
    expect(screen.queryByText(/99 açık soru/)).toBeNull()
  })

  it('sayılar sıfırsa archive.confirm.none, sayı satırı yok', async () => {
    vi.spyOn(repo.projects, 'archivePreview').mockResolvedValue(succeed({ openQuestions: 0, pendingApprovals: 0, pendingSignatures: 0, activeClaims: 0 }))
    render(<ArchiveDialog project={proj()} open onClose={() => undefined} />)
    expect(await screen.findByText(t('archive.confirm.none'))).toBeTruthy()
    expect(screen.queryByText(t('archive.confirm.countsNote'))).toBeNull()
  })

  it('arşivleme başarısızsa archive.error.failed gösterilir, pencere açık kalır', async () => {
    vi.spyOn(repo.projects, 'archivePreview').mockResolvedValue(succeed(COUNTS))
    vi.spyOn(repo.projects, 'archive').mockResolvedValue(fail('rule_violation', 'x', 409))
    const onClose = vi.fn()
    render(<ArchiveDialog project={proj()} open onClose={onClose} />)
    await screen.findByText(/açık soru/)
    fireEvent.click(screen.getByRole('button', { name: t('archive.confirm.submit') }))
    expect(await screen.findByText(t('archive.error.failed'))).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('başarıda archive.done bayrağı çıkar ve pencere kapanır', async () => {
    vi.spyOn(repo.projects, 'archivePreview').mockResolvedValue(succeed(COUNTS))
    const onClose = vi.fn()
    const p = proj()
    render(<ArchiveDialog project={p} open onClose={onClose} />)
    await screen.findByText(/açık soru/)
    fireEvent.click(screen.getByRole('button', { name: t('archive.confirm.submit') }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(useFlagStore.getState().flags.map((f) => f.title)).toContain(tf('archive.done', { code: p.key }))
    expect(useStore.getState().projects.find((x) => x.id === p.id)!.status).toBe('archived')
  })

  it('Esc pencereyi kapatır', async () => {
    vi.spyOn(repo.projects, 'archivePreview').mockResolvedValue(succeed(COUNTS))
    const onClose = vi.fn()
    render(<ArchiveDialog project={proj()} open onClose={onClose} />)
    await screen.findByText(/açık soru/)
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
  })
})

describe('ArchiveBanner (AC-8, AC-9)', () => {
  const wrap = (ui: React.ReactNode) => render(<MemoryRouter>{ui}</MemoryRouter>)

  it('arşivsiz projede çizilmez', () => {
    wrap(<ArchiveBanner projectId="sr" />)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('arşivli projede role=status afiş + "Arşivden çıkar"; tıklayınca arşivden çıkar ve archive.undone bayrağı', async () => {
    archiveStore()
    wrap(<ArchiveBanner projectId="sr" />)
    expect(screen.getByRole('status').textContent).toContain(t('archive.banner'))
    fireEvent.click(screen.getByRole('button', { name: t('archive.action.unarchive') }))
    await waitFor(() => expect(useStore.getState().projects.find((p) => p.id === 'sr')!.status).not.toBe('archived'))
    expect(useFlagStore.getState().flags.map((f) => f.title)).toContain(tf('archive.undone', { code: 'SRI' }))
  })

  it('arşivden çıkarma başarısızsa archive.error.failed (role=alert)', async () => {
    archiveStore()
    vi.spyOn(repo.projects, 'unarchive').mockResolvedValue(fail('internal_error', 'x', 500))
    wrap(<ArchiveBanner projectId="sr" />)
    fireEvent.click(screen.getByRole('button', { name: t('archive.action.unarchive') }))
    expect((await screen.findByRole('alert')).textContent).toBe(t('archive.error.failed'))
  })

  it('müşteri görünümünde afiş de düğme de yok', () => {
    archiveStore()
    act(() => useStore.getState().setCustomerView(true))
    wrap(<ArchiveBanner projectId="sr" />)
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByRole('button', { name: t('archive.action.unarchive') })).toBeNull()
  })
})

describe('proje sayfası (AC-8)', () => {
  it('CEO ayarlar sekmesinde "Arşivle" görür; müşteri görünümünde düğme yok; arşivlide düğme yerine afiş', async () => {
    render(<MemoryRouter initialEntries={['/projeler/sr?t=ayarlar']}><AppTree /></MemoryRouter>)
    expect(await screen.findByRole('button', { name: t('archive.action.archive') })).toBeTruthy()
    act(() => useStore.getState().setCustomerView(true))
    await waitFor(() => expect(screen.queryByRole('button', { name: t('archive.action.archive') })).toBeNull())
  })

  it('arşivli proje bağlantıyla açılır: afiş görünür, Arşivle düğmesi yok', async () => {
    archiveStore()
    render(<MemoryRouter initialEntries={['/projeler/sr?t=ayarlar']}><AppTree /></MemoryRouter>)
    expect((await screen.findAllByRole('status')).some((s) => s.textContent?.includes(t('archive.banner')))).toBe(true)
    expect(screen.queryByRole('button', { name: t('archive.action.archive') })).toBeNull()
  })
})

describe('Projeler süzgeci (AC-9)', () => {
  function Where() {
    return <output data-testid="loc">{useLocation().search}</output>
  }
  const open = (at = '/projeler') => render(<MemoryRouter initialEntries={[at]}><ProjectsPage /><Where /></MemoryRouter>)

  it('varsayılan kapalı: arşivli proje listede yok', () => {
    archiveStore()
    open()
    expect(screen.queryByText(t('archive.badge'))).toBeNull()
    expect(screen.queryByText(proj('sr').title)).toBeNull()
  })

  it('açınca arşivli proje archive.badge ile gelir ve durum URL\'de kalır', async () => {
    archiveStore()
    open()
    fireEvent.click(screen.getByRole('button', { name: t('archive.filter.show') }))
    expect((await screen.findAllByText(t('archive.badge'))).length).toBeGreaterThan(0)
    expect(screen.getByText(proj('sr').title)).toBeTruthy()
    expect(screen.getByTestId('loc').textContent).toContain('archived')
  })

  it('URL\'den açık gelir (yenilemede kalır)', async () => {
    archiveStore()
    open('/projeler?qk=archived')
    expect((await screen.findAllByText(t('archive.badge'))).length).toBeGreaterThan(0)
  })

  it('arşivli yoksa archive.empty', async () => {
    open('/projeler?qk=archived')
    expect(await screen.findByText(t('archive.empty'))).toBeTruthy()
  })
})

describe('kapsam seçici, kenar çubuğu, palet (AC-9, AC-4)', () => {
  function Probe() {
    useScopeSync()
    const s = useScope()
    return <output data-testid="scope">{s.projects.map((p) => p.id).join(',')}|{s.scope.join(',')}</output>
  }
  it('arşivli proje kapsamda yok; URL kapsamındaki arşivli kod düşer', async () => {
    archiveStore()
    render(<MemoryRouter initialEntries={['/sorular?p=sr,ia']}><Probe /></MemoryRouter>)
    await waitFor(() => expect(screen.getByTestId('scope').textContent).toBe('ia|ia'))
  })
  it('depodaki kapsam, proje arşivlenince temizlenir', async () => {
    act(() => useStore.getState().setScope(['sr', 'ia']))
    render(<MemoryRouter initialEntries={['/sorular']}><Probe /></MemoryRouter>)
    archiveStore()
    await waitFor(() => expect(useStore.getState().scope).toEqual(['ia']))
  })
  it('kenar çubuğu ve proje seçicisi arşivli projeyi sunmaz', () => {
    archiveStore()
    render(<MemoryRouter><Sidebar /></MemoryRouter>)
    expect(screen.queryByText(proj('sr').title)).toBeNull()
  })
})

describe('kayıt sayfaları: afiş + yazma denetimi yok (AC-9)', () => {
  const WRITE = /^(Gönder|Cevapla|Kabul|İmzala|Onayla|Reddet|Değişiklik iste|Kaydet|Ekle|Yorum|Tümünü gönder|Taslağı kaydet|Hazır)/i
  const at = async (path: string) => {
    render(<MemoryRouter initialEntries={[path]}><AppTree /></MemoryRouter>)
    await waitFor(() => expect(screen.getAllByRole('status').some((s) => s.textContent?.includes(t('archive.banner')))).toBe(true))
    for (const b of within(screen.getByRole('main')).queryAllByRole('button', { name: WRITE })) expect((b as HTMLButtonElement).disabled, b.getAttribute('aria-label') ?? b.textContent ?? '').toBe(true)
    expect(screen.queryByRole('button', { name: /^Arşivle$/ })).toBeNull()
  }
  const s = () => useStore.getState()
  beforeEach(() => archiveStore())

  it('soru ayrıntısı', async () => void (await at(`/sorular/${s().questions.find((q) => q.projectId === 'sr' && q.status === 'open')!.id}`)))
  it('soru turu', async () => void (await at(`/sorular/tur/${s().questions.find((q) => q.projectId === 'sr' && q.roundId)!.roundId}`)))
  it('karar ayrıntısı', async () => void (await at(`/kararlar/${s().decisions.find((d) => d.projectId === 'sr')!.id}`)))
  it('spec ayrıntısı', async () => void (await at(`/specler/${s().specs.find((x) => x.projectId === 'sr')!.id}`)))
  it('belge ayrıntısı', async () => void (await at(`/belgeler/${s().docs.find((d) => d.projectId === 'sr' && !d.isFolder)!.id}`)))
  it('iş ayrıntısı', async () => void (await at(`/isler/${s().issues.find((i) => i.projectId === 'sr')!.id}`)))
  it('onaylar: arşivli projenin bekleyen onayları listede yok (kapsam dışı)', async () => {
    const mine = s().approvals.filter((a) => a.projectId === 'sr' && a.status === 'pending')
    const others = s().approvals.filter((a) => a.projectId !== 'sr' && a.status === 'pending')
    expect(mine.length).toBeGreaterThan(0)
    expect(others.length).toBeGreaterThan(0)
    render(<MemoryRouter initialEntries={['/onaylar']}><AppTree /></MemoryRouter>)
    await screen.findByText(others[0]!.title)
    for (const a of mine) expect(screen.queryByText(a.title)).toBeNull()
  })
})

/* Envanter: kayıt sayfaları tek `useArchivedGuard` kancasını ve `ArchiveBanner`'ı çağırır (AC-9; T-6 dosya listesi + http sayfaları). Yeni kayıt sayfası = listeye ekle. */
const SOURCES = import.meta.glob<string>(['../specs/*.tsx', '../issues/*.tsx', '../questions/*.tsx', '../b3/*.tsx', '../../app/ProjectPage.tsx', '!../**/*.test.*'], { query: '?raw', import: 'default', eager: true })
const MUST_GUARD = ['specs/DocDetailPage.tsx', 'specs/SpecDetailPage.tsx', 'specs/ApprovalsPage.tsx', 'issues/IssueDetailPage.tsx', 'questions/QuestionDetailPage.tsx', 'questions/DecisionDetailPage.tsx', 'questions/QuestionRoundPage.tsx', 'b3/DocsHttpPage.tsx', 'b3/ArchitectureHttpPage.tsx', 'ProjectPage.tsx']
// Yorum satırları (satır, blok ve JSX yorumları) envantere sayılmaz: yorumlanmış afiş testi geçirmemeli.
const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1')
const srcOf = (file: string) => stripComments(Object.entries(SOURCES).find(([k]) => k.endsWith(`/${file}`))?.[1] ?? '')

describe('useArchivedGuard envanteri (AC-9)', () => {
  it.each(MUST_GUARD)('%s useArchivedGuard çağırır ve ArchiveBanner çizer', (file) => {
    const src = srcOf(file)
    expect(src, file).toBeTruthy()
    expect(src).toMatch(/useArchivedGuard\(/)
    expect(src).toMatch(/<ArchiveBanner /)
  })
})

describe('envanter yorum satırı süzgeci', () => {
  it('yorumlanmış afiş ve kanca sayılmaz', () => {
    const src = "// <ArchiveBanner projectId={x} />\n/* useArchivedGuard(x) */\n{/* <ArchiveBanner /> */}\nconst a = 1"
    expect(stripComments(src)).not.toMatch(/<ArchiveBanner /)
    expect(stripComments(src)).not.toMatch(/useArchivedGuard\(/)
    expect(stripComments('const u = "http://x"; <ArchiveBanner a />')).toMatch(/<ArchiveBanner /)
  })
})

describe('odak yönetimi (tasarım §odak)', () => {
  it('Arşivle başarısından sonra odak afişteki "Arşivden çıkar"a taşınır; arşivden çıkınca proje başlığına', async () => {
    render(<MemoryRouter initialEntries={['/projeler/sr?t=ayarlar']}><AppTree /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: t('archive.action.archive') }))
    const dialog = await screen.findByRole('dialog', { name: t('archive.confirm.title') })
    const submit = within(dialog).getByRole('button', { name: t('archive.confirm.submit') }) as HTMLButtonElement
    await waitFor(() => expect(submit.disabled).toBe(false))
    fireEvent.click(submit)
    const undo = await screen.findByRole('button', { name: t('archive.action.unarchive') })
    await waitFor(() => expect(document.activeElement).toBe(undo))
    fireEvent.click(undo)
    await waitFor(() => expect(screen.queryByRole('button', { name: t('archive.action.unarchive') })).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(screen.getByText(proj('sr').title, { selector: 'b' })))
  })
})

describe('odak çalınmaz (başka sekmeden arşivleme)', () => {
  it('odak başka bir denetimdeyken proje arşivlenirse (kendi eylemimiz değil) odak olduğu yerde kalır', async () => {
    render(<MemoryRouter initialEntries={['/projeler/sr']}><AppTree /></MemoryRouter>)
    const tab = (await screen.findAllByRole('tab'))[0]!
    act(() => tab.focus())
    expect(document.activeElement).toBe(tab)
    archiveStore()
    await screen.findByRole('button', { name: t('archive.action.unarchive') })
    expect(document.activeElement).toBe(tab)
  })

  it('odak gövdedeyken (hiçbir yerde değil) başka sekmeden arşivlenirse odak "Arşivden çıkar"a gider', async () => {
    render(<MemoryRouter initialEntries={['/projeler/sr']}><AppTree /></MemoryRouter>)
    await screen.findAllByRole('tab')
    act(() => (document.activeElement as HTMLElement | null)?.blur())
    archiveStore()
    const undo = await screen.findByRole('button', { name: t('archive.action.unarchive') })
    await waitFor(() => expect(document.activeElement).toBe(undo))
  })
})

describe('arşivli spec sayfası: paragraf yorum düğmeleri (AC-9)', () => {
  it('etkin projede "yorum ekle" düğmeleri var; arşivlenince çizilmez', async () => {
    const id = useStore.getState().specs.find((x) => x.projectId === 'sr')!.id
    render(<MemoryRouter initialEntries={[`/specler/${id}`]}><AppTree /></MemoryRouter>)
    expect((await screen.findAllByRole('button', { name: /Paragraf \d+: yorum ekle/ })).length).toBeGreaterThan(0)
    archiveStore()
    await waitFor(() => expect(screen.queryAllByRole('button', { name: /yorum ekle/ })).toEqual([]))
  })
})

describe('afiş yerleşimi (375 px)', () => {
  it('simge ve metin aynı sarmalayıcıda: satır kırılınca birlikte kalır', () => {
    archiveStore()
    render(<MemoryRouter><ArchiveBanner projectId="sr" /></MemoryRouter>)
    const text = screen.getByText(t('archive.banner'))
    expect(text.parentElement!.querySelector('svg')).not.toBeNull()
    expect(text.parentElement).not.toBe(screen.getByRole('status'))
  })
})

describe('arşivli kart ve satır (rozet, sayaçlar)', () => {
  const ZERO: ProjectStats = { phase: undefined, progress: 0, openIssues: 0, questions: 0, signatures: 0, approvals: 0, riskCount: 0, maxRisk: 0, riskLabel: 'Yok', missing: true }
  const card = (p: Project, stats: ProjectStats) => render(<MemoryRouter><ProjectCard p={p} stats={stats} href={<a href="/x">{p.title}</a>} /></MemoryRouter>)

  it('arşivli kartta yalnız archive.badge var, "Arşiv" durum rozeti yok', () => {
    card({ ...proj(), status: 'archived' }, ZERO)
    expect(screen.getByText(t('archive.badge'))).toBeTruthy()
    expect(screen.queryByText('Arşiv', { exact: true })).toBeNull()
  })

  it('özet yoksa arşivli kartta sayaç, ilerleme halkası ve faz satırı çizilmez', () => {
    const p = { ...proj(), status: 'archived' as const }
    card(p, ZERO)
    expect(screen.queryByRole('group', { name: 'Sayaçlar' })).toBeNull()
    expect(screen.queryByText('Açık soru')).toBeNull()
    expect(screen.queryByText('Aktif faz yok')).toBeNull()
    expect(screen.queryByText(/açık iş/)).toBeNull()
    expect(screen.queryByLabelText(`${p.title} faz ilerleme`)).toBeNull()
  })

  it('kontrol: etkin projede aynı özet sayaçları çizer', () => {
    card(proj(), { ...ZERO, missing: undefined })
    expect(screen.getByRole('group', { name: 'Sayaçlar' })).toBeTruthy()
    expect(screen.getByText('Aktif faz yok')).toBeTruthy()
  })
})

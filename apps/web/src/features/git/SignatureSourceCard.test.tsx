import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../../mocks/store'
import { repo, type Result } from '../../repo'
import { useFlagStore } from '../../ui/flags'
import { SignatureSourceCard } from './SignatureSourceCard'

type State = { source: 'tabtab' | 'git'; pendingApprovals: number; awaitingSpecs: number; affectedIssues: number }
const state = (over: Partial<State> = {}): State => ({ source: 'tabtab', pendingApprovals: 0, awaitingSpecs: 0, affectedIssues: 0, ...over })
const ok = <T,>(data: T): Promise<Result<T>> => Promise.resolve({ ok: true, data })
const no = (reason: string): Promise<Result<never>> => Promise.resolve({ ok: false, code: 'x', reason, status: 500 })
const answer = (s: Partial<State> = {}) => vi.spyOn(repo.specs, 'signatureSource').mockImplementation(() => ok(state(s)))
const show = (connected: boolean | null | undefined = true, client = new QueryClient()) =>
  render(
    <QueryClientProvider client={client}>
      <SignatureSourceCard projectId="sr" connected={connected} />
    </QueryClientProvider>,
  )
const button = (name: string) => screen.findByRole('button', { name }) as Promise<HTMLButtonElement>
const card = () => screen.getByRole('region', { name: 'Spec imza kaynağı' })

beforeEach(() => {
  vi.restoreAllMocks()
  useStore.getState().resetMock()
  useFlagStore.setState({ flags: [], ringTick: 0 })
})

describe('Spec imza kaynağı kartı', () => {
  it('yükleniyor: durum bölgesi yükleme metnini okur, düğme yok', () => {
    vi.spyOn(repo.specs, 'signatureSource').mockImplementation(() => new Promise(() => undefined))
    show()
    expect(within(card()).getByRole('status').textContent).toContain('Spec imza kaynağı yükleniyor.')
    expect(within(card()).queryByRole('button')).toBeNull()
  })

  it('tabtab: kaynak sözcüğü, metin ve geçiş düğmesi', async () => {
    answer()
    show()
    expect((await button('Git imzasına geç')).disabled).toBe(false)
    expect(within(card()).getByText('Kaynak: TabTab')).toBeTruthy()
    expect(within(card()).getByText('İmza TabTab\'da atılır. İmzasız spec\'e bağlı iş başlayamaz.')).toBeTruthy()
  })

  it('git: kaynak sözcüğü, metin ve dönüş düğmesi; bekleyen onay satırı yok', async () => {
    answer({ source: 'git', pendingApprovals: 2 })
    show()
    expect((await button('TabTab imzasına dön')).disabled).toBe(false)
    expect(within(card()).getByText('Kaynak: Git')).toBeTruthy()
    expect(within(card()).getByText(/Reddedilen spec'e bağlı iş yine ilerletilemez\./)).toBeTruthy()
    expect(within(card()).queryByText(/Bekleyen/)).toBeNull()
  })

  it('tabtab ve bağlantı yok: düğme kapalı ve açıklaması bağlı', async () => {
    answer()
    show(false)
    const b = await button('Git imzasına geç')
    expect(b.disabled).toBe(true)
    expect(document.getElementById(b.getAttribute('aria-describedby') ?? '')?.textContent).toBe('Önce git bağlantısını kurun.')
  })

  it('git ve bağlantı yok: kilit olmadığı yazar, dönüş açık', async () => {
    answer({ source: 'git' })
    show(false)
    expect((await button('TabTab imzasına dön')).disabled).toBe(false)
    expect(within(card()).getByText('Git bağlantısı yok; bu projede şu an hiçbir imza kilidi yok.')).toBeTruthy()
  })

  it.each([
    [1, 'Bekleyen 1 spec imzası var. Önce onu sonuçlandırın.'],
    [3, 'Bekleyen 3 spec imzası var. Önce onları sonuçlandırın.'],
  ])('bekleyen onay %i: satır yazar, geçiş kapalı', async (n, text) => {
    answer({ pendingApprovals: n })
    show()
    expect((await button('Git imzasına geç')).disabled).toBe(true)
    expect(within(card()).getByText(text)).toBeTruthy()
  })

  it.each(['tabtab', 'git'] as const)('arşivli proje (%s): düğme kapalı', async (source) => {
    useStore.setState((s) => ({ projects: s.projects.map((p) => (p.id === 'sr' ? { ...p, status: 'archived' as const } : p)) }))
    answer({ source })
    show()
    const b = await button(source === 'git' ? 'TabTab imzasına dön' : 'Git imzasına geç')
    expect(b.disabled).toBe(true)
    expect(within(card()).getByText('Proje arşivde.')).toBeTruthy()
  })

  it('okuma hatası: uyarı ve yeniden dene', async () => {
    const spy = vi.spyOn(repo.specs, 'signatureSource').mockImplementationOnce(() => no('Sunucu hatası.')).mockImplementation(() => ok(state()))
    show()
    expect((await screen.findByRole('alert')).textContent).toContain('Ayar okunamadı.')
    fireEvent.click(screen.getByRole('button', { name: 'Yeniden dene' }))
    expect(await button('Git imzasına geç')).toBeTruthy()
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('git\'e geçiş: onay penceresi, Vazgeç istek göndermez, onay gönderir ve sorgular yenilenir', async () => {
    answer()
    const put = vi.spyOn(repo.specs, 'setSignatureSource').mockImplementation(() => ok(state({ source: 'git' })))
    const client = new QueryClient()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    show(true, client)
    fireEvent.click(await button('Git imzasına geç'))
    const dialog = screen.getByRole('dialog', { name: 'Git imzasına geçilsin mi?' })
    const body = document.getElementById(dialog.getAttribute('aria-describedby') ?? '')
    expect(body?.textContent).toBe('Bu projede imza kilidi kapanır. TabTab git imzasını doğrulamaz. İmza için işi durduran tek şey deponuzdaki kancalardır.')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Vazgeç' }))
    expect(put).not.toHaveBeenCalled()
    fireEvent.click(await button('Git imzasına geç'))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Git imzasına geç' }))
    expect(await button('TabTab imzasına dön')).toBeTruthy()
    expect(put).toHaveBeenCalledWith('sr', 'git')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(invalidate).toHaveBeenCalled()
    expect(useFlagStore.getState().flags.map((f) => f.title)).toEqual(['İmza kaynağı artık git.'])
  })

  it.each([
    [2, 3, '2 spec için imza kartı açılacak. Süren 3 iş, spec\'i imzalanana kadar ilerletilemez.', 'İmza kaynağı artık TabTab. 2 imza kartı açıldı.'],
    [0, 0, 'Açılacak imza kartı yok. Bu değişiklikten etkilenen süren iş yok.', 'İmza kaynağı artık TabTab. İmza kartı açılmadı.'],
  ])('tabtab\'a dönüş (%i kart, %i iş): pencere ve sonuç metni', async (n, m, text, done) => {
    answer({ source: 'git', awaitingSpecs: n, affectedIssues: m })
    vi.spyOn(repo.specs, 'setSignatureSource').mockImplementation(() => ok(state({ pendingApprovals: n })))
    show()
    fireEvent.click(await button('TabTab imzasına dön'))
    const dialog = screen.getByRole('dialog', { name: 'TabTab imzasına dönülsün mi?' })
    expect(document.getElementById(dialog.getAttribute('aria-describedby') ?? '')?.textContent).toBe(text)
    fireEvent.click(within(dialog).getByRole('button', { name: 'TabTab imzasına dön' }))
    await waitFor(() => expect(useFlagStore.getState().flags.map((f) => f.title)).toEqual([done]))
  })

  it('istek sürerken: kaydediliyor metni, düğme kapalı', async () => {
    answer()
    let finish: (r: Result<State>) => void = () => undefined
    vi.spyOn(repo.specs, 'setSignatureSource').mockImplementation(() => new Promise((r) => (finish = r)))
    show()
    const open = await button('Git imzasına geç')
    fireEvent.click(open)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Git imzasına geç' }))
    expect(await within(card()).findByText('Ayar değiştiriliyor.')).toBeTruthy()
    expect(open.disabled).toBe(true)
    await act(async () => finish({ ok: false, code: 'x', reason: 'İşlem tamamlanamadı.', status: 400 }))
    expect((await screen.findByRole('alert')).textContent).toBe('Ayar değiştirilemedi. Yeniden deneyin.')
    expect(open.disabled).toBe(false)
  })

  it('sunucunun bildiği ret metni olduğu gibi gösterilir', async () => {
    answer()
    vi.spyOn(repo.specs, 'setSignatureSource').mockImplementation(() => no('Proje arşivde; değişiklik yapılamaz. Önce arşivden çıkarın.'))
    show()
    fireEvent.click(await button('Git imzasına geç'))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Git imzasına geç' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Proje arşivde; değişiklik yapılamaz. Önce arşivden çıkarın.')
  })

  it('müşteri görünümünde kart yok ve istek gönderilmez', () => {
    useStore.setState({ customerView: true })
    const spy = answer()
    show()
    expect(screen.queryByRole('region', { name: 'Spec imza kaynağı' })).toBeNull()
    expect(spy).not.toHaveBeenCalled()
  })
})

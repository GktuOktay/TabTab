import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../../mocks/store'
import { repo, type Result, type SpecGitSignatureView, type SpecView } from '../../repo'
import { SpecDetailPage } from './SpecDetailPage'
import { SpecGitCard } from './SpecGitCard'

const sig = (over: Partial<SpecGitSignatureView> = {}): SpecGitSignatureView => ({ source: 'tabtab', status: 'matched', match: 'content', path: 'specs/done/0004-ajan-siniri.md', branch: 'main', commit: 'abcdef1234567890abcdef1234567890abcdef12', signature: 'none', ...over })
const unmatched = { match: null, path: null, branch: null, commit: null, signature: null }
const ok = <T,>(data: T): Promise<Result<T>> => Promise.resolve({ ok: true, data })
const answer = (over: Partial<SpecGitSignatureView> = {}) => vi.spyOn(repo.specs, 'gitSignature').mockImplementation(() => ok(sig(over)))
const show = (id = 'spec-0004', query = '') =>
  render(
    <MemoryRouter initialEntries={[`/specler/${id}${query}`]}>
      <Routes>
        <Route path="/specler/:id" element={<SpecDetailPage />} />
      </Routes>
    </MemoryRouter>,
  )
const card = () => screen.getByRole('region', { name: 'Git imzası' })
const status = () => within(card()).getByRole('status')
const gitMode = () => useStore.setState((s) => ({ specs: s.specs.map((x) => (x.id === 'spec-0004' ? { ...x, signatureSource: 'git' as const } : x)) }))

beforeEach(() => {
  vi.restoreAllMocks()
  useStore.getState().resetMock()
})

describe('Git imzası kartı', () => {
  it('yükleniyor', () => {
    vi.spyOn(repo.specs, 'gitSignature').mockImplementation(() => new Promise(() => undefined))
    show()
    expect(status().textContent).toBe('OkunuyorGit durumu okunuyor.')
  })

  it.each([
    ['not_connected', 'Bağlantı yok', 'Bu projede git bağlantısı yok.'],
    ['not_found', 'Dosya bulunamadı', 'Depoda bu spec\'e karşılık gelen dosya bulunamadı.'],
    ['ambiguous', 'Birden çok dosya', 'Depoda bu spec\'e uyan birden çok dosya var.'],
  ] as const)('%s: sözcük ve cümle, dosya bilgisi yok', async (state, word, sentence) => {
    answer({ status: state, ...unmatched })
    show()
    expect(await within(card()).findByText(word)).toBeTruthy()
    expect(status().textContent).toBe(word + sentence)
    expect(within(card()).queryByText('Dosya yolu')).toBeNull()
    expect(within(card()).getByText('Salt okunur. TabTab git imzasını doğrulamaz; bu kart hiçbir kilidi açmaz.')).toBeTruthy()
  })

  it('dosya bulunamadı: Git sekmesi bağlantısı', async () => {
    answer({ status: 'not_found', ...unmatched })
    show()
    expect((await within(card()).findByRole('link', { name: 'Git sekmesini aç' })).getAttribute('href')).toBe('/projeler/sr?t=git')
  })

  it.each([
    ['none', 'İmza yok', 'Git imzası yok.'],
    ['content_matches', 'Doğrulanmadı', 'İmza dosyası var, özeti depodaki dosyayla aynı (doğrulanmadı).'],
    ['content_changed', 'Dosya değişmiş', 'İmza dosyası var, depodaki dosya sonradan değişmiş (doğrulanmadı).'],
    ['path_mismatch', 'Yol uyuşmuyor', 'İmza dosyası başka bir yolu gösteriyor.'],
    ['unreadable', 'İmza okunamadı', 'İmza dosyası okunamadı.'],
  ] as const)('eşleşen dosya, imza %s: sözcük, cümle, yol, dal, commit; olumlu ton yok', async (signature, word, sentence) => {
    answer({ signature })
    show()
    expect(await within(card()).findByText(word)).toBeTruthy()
    expect(status().textContent).toBe(word + sentence)
    for (const value of ['specs/done/0004-ajan-siniri.md', 'main', 'abcdef1234567890abcdef1234567890abcdef12']) expect(within(card()).getByText(value)).toBeTruthy()
    expect(card().querySelector('.loz')?.className).toMatch(/^loz (def|warn)$/)
  })

  it('yalnız başlık eşleşmesi: fark notu imza cümlesinden önce, sözcük "Metin farklı"', async () => {
    answer({ match: 'title', signature: 'content_matches' })
    show()
    expect(await within(card()).findByText('Metin farklı')).toBeTruthy()
    expect(status().textContent).toBe('Metin farklıDepodaki metin TabTab\'daki sürümden farklı.İmza dosyası var, özeti depodaki dosyayla aynı (doğrulanmadı).')
    expect(card().querySelector('.loz')?.className).toMatch(/^loz (def|warn)$/)
  })

  it.each([
    ['okuma hatası', () => ok(sig({ status: 'read_failed', ...unmatched }))],
    ['istek hatası', (): Promise<Result<SpecGitSignatureView>> => Promise.resolve({ ok: false, code: 'x', reason: 'y', status: 500 })],
  ])('%s: uyarı ve yeniden dene', async (_name, first) => {
    const spy = vi.spyOn(repo.specs, 'gitSignature').mockImplementationOnce(first).mockImplementation(() => ok(sig()))
    show()
    expect((await within(card()).findByRole('alert')).textContent).toContain('Depo okunamadı.')
    fireEvent.click(within(card()).getByRole('button', { name: 'Yeniden dene' }))
    expect(await within(card()).findByText('İmza yok')).toBeTruthy()
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('müşteri görünümünde kart yok ve istek gönderilmez', () => {
    useStore.setState({ customerView: true })
    const spy = answer()
    render(<MemoryRouter><SpecGitCard spec={useStore.getState().specs.find((s) => s.id === 'spec-0005') as unknown as SpecView} /></MemoryRouter>)
    expect(screen.queryByRole('region', { name: 'Git imzası' })).toBeNull()
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('spec sayfası, imza kaynağı git', () => {
  it('İmzala düğmesi ve imza notları yok; Değişiklik iste ve Reddet kalır', () => {
    answer()
    gitMode()
    show()
    expect(screen.queryByRole('button', { name: 'İmzala' })).toBeNull()
    expect(screen.getByText('Bu projede imza git\'te atılır.')).toBeTruthy()
    expect(screen.queryByText(/ajan imzalayamaz/)).toBeNull()
    expect(screen.queryByText(/İmza için spec/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Değişiklik iste' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Reddet' }))
    expect(within(screen.getByRole('dialog')).getByText('Süren iş yerinde kalır, ilerletilemez.')).toBeTruthy()
  })

  it('?imzala=1 imza penceresini açmaz', () => {
    answer()
    gitMode()
    show('spec-0004', '?imzala=1')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('tabtab kaynağında ret penceresinde git satırı yok ve ?imzala=1 pencereyi açar', () => {
    answer()
    show('spec-0004', '?imzala=1')
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Vazgeç' }))
    fireEvent.click(screen.getByRole('button', { name: 'Reddet' }))
    expect(within(screen.getByRole('dialog')).queryByText('Süren iş yerinde kalır, ilerletilemez.')).toBeNull()
  })

  it('müşteri görünümünde ?imzala=1 pencereyi açmaz', () => {
    useStore.setState((s) => ({ customerView: true, specs: s.specs.map((x) => (x.id === 'spec-0004' ? { ...x, visibility: 'customer' as const } : x)) }))
    show('spec-0004', '?imzala=1')
    expect(screen.getByRole('heading', { level: 1 })).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

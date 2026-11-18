import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { AT, P1, page, project, uid } from '../../test/fixtures'

vi.setConfig({ testTimeout: 30_000 })

// WP-8 (http modu): Plan sayfası "Müşteri planı" / "Teknik plan" sekmeleri, sunucuda derlenen müşteri özeti, kalem yönetimi,
// iki yönlü bağlar, dışa aktarma bağlantıları.
const B = 'http://tabtab.test/api/v1'
const server = setupServer()
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterAll(() => server.close())
afterEach(() => {
  server.resetHandlers()
  vi.unstubAllEnvs()
  sessionStorage.clear()
})

const I1 = uid(91)
const I2 = uid(92)
const ITEM = uid(93)
const CDOC = uid(94)
const TDOC = uid(95)
let created: unknown = null
let ensured = 0
let set: Record<string, unknown>

const summary = {
  projectId: P1,
  projectCode: 'SR',
  projectTitle: 'Sunucu Projesi',
  customerName: 'Acme',
  generatedAt: AT,
  goal: { purpose: 'Müşteri amacı', objectives: ['Hızlı giriş'], successCriteria: [] },
  items: [{ id: ITEM, title: 'Giriş ekranı teslimi', detail: 'Kullanıcılar giriş yapar', links: [{ type: 'issue', key: 'SR-1', title: 'Giriş işi' }] }],
  phases: [{ key: 'SR-F1', title: 'Aşama bir', status: 'active', start: '2026-01-01', end: '2026-03-01', progress: 40, summary: 'Temel kurulum', late: true }],
  requirements: [{ key: 'SR-R1', title: 'Giriş ekranı', status: 'planned', acceptance: [] }],
  deliveries: [{ key: 'SR-TS1', title: 'İlk sürüm', status: 'delivered', version: '1.0.0', releaseNotes: '' }],
  decisions: [{ key: 'SR-K1', title: 'Veritabanı', chosen: 'SQLite', why: 'Tek sunucu yeterli' }],
  risks: [{ key: 'SR-RK1', title: 'Takvim riski', level: 'high', mitigation: 'Ek kaynak' }],
  planBody: null,
}
const item = { id: ITEM, projectId: P1, position: 0, title: 'Giriş ekranı teslimi', detail: '', createdAt: AT, updatedAt: AT, rowVersion: 1, links: [
  { type: 'issue', id: I1, key: 'SR-1', title: 'Giriş işi', customerVisible: true },
  { type: 'issue', id: I2, key: 'SR-2', title: 'İç iş', customerVisible: false },
] }

beforeEach(() => {
  created = null
  ensured = 0
  set = { projectId: P1, customerDocId: CDOC, technicalDocId: TDOC, customerDocKey: 'SR-DOK1', technicalDocKey: 'SR-DOK2', items: [item] }
  vi.stubEnv('VITE_DATA_SOURCE', 'http')
  vi.stubEnv('VITE_API_BASE', B)
  vi.resetModules()
  server.use(
    http.get(`${B}/me`, () => HttpResponse.json({ kind: 'ceo', customerView: false, csrfToken: 'csrf-token-0123456789' })),
    http.get(`${B}/projects`, () => HttpResponse.json(page([project(P1, { title: 'Sunucu Projesi' })]))),
    http.get(`${B}/counters`, () => HttpResponse.json({ questions: 0, approvals: 0, expectations: 0, notifications: 0 })),
    http.get(`${B}/notifications`, () => HttpResponse.json(page([]))),
    ...['approvals', 'decisions', 'expectations', 'issues', 'questions', 'specs', 'audit', 'phases', 'work-packages', 'goals', 'requirements', 'risks', 'deliveries', 'reports', 'documents'].map((r) => http.get(`${B}/${r}`, () => HttpResponse.json(page([])))),
    http.get(`${B}/agents`, () => HttpResponse.json([])),
    http.get(`${B}/projects/${P1}/plans`, () => HttpResponse.json(set)),
    http.get(`${B}/projects/${P1}/plans/customer-summary`, () => HttpResponse.json(summary)),
    http.post(`${B}/projects/${P1}/plans\\:ensure`, () => {
      ensured++
      return HttpResponse.json(set)
    }),
    http.post(`${B}/projects/${P1}/plans/items`, async ({ request }) => {
      created = await request.json()
      return HttpResponse.json({ ...item, id: uid(96), title: 'Yeni kalem', links: [] }, { status: 201 })
    }),
    http.delete(`${B}/plans/items/${ITEM}`, () => new HttpResponse(null, { status: 204 })),
    http.get(`${B}/projects/:id/:sub`, () => HttpResponse.json([])),
  )
})

async function mount(path: string) {
  const { AppTree } = await import('../../app/App')
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppTree />
    </MemoryRouter>,
  )
}

describe('Plan sayfası (http): iki ayrı plan', () => {
  it('iki sekme; müşteri planı özeti müşterinin göreceği içerikle: neden metni, ilerleme, gecikme, dışa aktarma bağlantıları', async () => {
    await mount('/plan?plan=musteri')
    expect(await screen.findByRole('tab', { name: 'Müşteri planı' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Teknik plan' })).toBeTruthy()
    expect(await screen.findByText('Müşteri amacı')).toBeTruthy()
    expect(screen.getByText('Aşama bir')).toBeTruthy()
    expect(screen.getByText('Gecikti')).toBeTruthy()
    expect(screen.getByRole('progressbar', { name: 'Aşama bir ilerleme' }).getAttribute('aria-valuenow')).toBe('40')
    const dec = screen.getByRole('region', { name: 'Kararlar ve nedenleri' })
    expect(within(dec).getByText(/Tek sunucu yeterli/)).toBeTruthy()
    expect(within(dec).getByText(/SQLite/)).toBeTruthy()
    // dışa aktarma: yazdır (PDF) düğmesi ve HTML indirme bağlantısı
    expect(screen.getByRole('button', { name: /Yazdır/ })).toBeTruthy()
    const dl = screen.getByRole('link', { name: /HTML olarak indir/ })
    expect(dl.getAttribute('href')).toBe(`${B}/projects/${P1}/plans/customer-export?format=html&download=1`)
  })

  it('kalemler teknik kayıtlara bağlı (iş bağlantısı, iç hedef işaretli); kalem ekle ve sil ağ çağrısı yapar', async () => {
    await mount('/plan?plan=musteri')
    const list = await screen.findByRole('list', { name: 'Kalemler' })
    expect(within(list).getByRole('link', { name: 'Teknik kayıt SR-1' }).getAttribute('href')).toBe(`/isler/${I1}`)
    expect(within(list).getByText('(iç)')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Kalem başlığı'), { target: { value: 'Yeni kalem' } })
    fireEvent.click(screen.getByRole('button', { name: 'Kalem ekle' }))
    await waitFor(() => expect(created).toEqual({ title: 'Yeni kalem', detail: '', links: [] }))
    let deleted = false
    server.use(http.delete(`${B}/plans/items/${ITEM}`, () => ((deleted = true), new HttpResponse(null, { status: 204 }))))
    fireEvent.click(screen.getByRole('button', { name: 'Giriş ekranı teslimi kalemini sil' }))
    await waitFor(() => expect(deleted).toBe(true))
  })

  it('plan belgeleri yoksa "Plan belgelerini aç" ensure çağırır', async () => {
    set = { projectId: P1, customerDocId: null, technicalDocId: null, customerDocKey: null, technicalDocKey: null, items: [] }
    await mount('/plan?plan=musteri')
    fireEvent.click(await screen.findByRole('button', { name: 'Plan belgelerini aç' }))
    await waitFor(() => expect(ensured).toBe(1))
  })

  it('teknik plan sekmesi: yol haritası + müşteri planı eşleşmesi, çapraz bağlar ve geri dönüş', async () => {
    await mount('/plan?plan=teknik')
    const card = await screen.findByText('Müşteri planı ile eşleşme')
    expect(card).toBeTruthy()
    const map = await screen.findByRole('list', { name: 'Müşteri planı kalemleri ve teknik karşılıkları' })
    expect(within(map).getByRole('link', { name: 'SR-1' }).getAttribute('href')).toBe(`/isler/${I1}`)
    expect(screen.getByRole('link', { name: 'Teknik plan belgesi' }).getAttribute('href')).toBe(`/belgeler/${TDOC}`)
    expect(screen.getByRole('tab', { name: 'Yol haritası' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Müşteri planı sekmesi' }))
    expect(await screen.findByText('Müşteri amacı')).toBeTruthy()
  })
})

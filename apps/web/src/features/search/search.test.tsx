import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { AT, P1, page, project, uid } from '../../test/fixtures'
import { parseMarked } from './marked.lib'

vi.setConfig({ testTimeout: 30_000 })

// Genel arama sayfası (/ara) ve palet "Tümünü gör": gruplama, sayılar, vurgu, klavye, süzgeç/sayfalama, boş/hata durumları.
const B = 'http://tabtab.test/api/v1'
const server = setupServer()
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterAll(() => server.close())
afterEach(() => {
  server.resetHandlers()
  vi.unstubAllEnvs()
  sessionStorage.clear()
})

const I1 = uid(81)
const D1 = uid(82)
const M1 = uid(83)
const C1 = uid(84)
const hit = (over: Record<string, unknown>) => ({ type: 'issue', id: I1, key: 'SR-1', projectId: P1, title: 'Kullanıcı girişi', titleMarked: '[[Kullanıcı]] girişi', snippet: 'Yeni [[kullanıcı]] kaydı', rank: -1, status: 'doing', date: AT, parentId: null, ...over })
const ALL = [
  hit({}),
  hit({ type: 'document', id: D1, key: 'SR-DOK1', title: 'Kullanıcı rehberi', titleMarked: '[[Kullanıcı]] rehberi', status: 'draft' }),
  hit({ type: 'chat', id: M1, key: 'SR', title: 'ceo · SR', titleMarked: 'ceo · SR', snippet: 'bir [[kullanıcı]] sordu', status: null, parentId: C1 }),
]
let calls: URLSearchParams[] = []
let mode: 'ok' | 'error' = 'ok'

beforeEach(() => {
  calls = []
  mode = 'ok'
  vi.stubEnv('VITE_DATA_SOURCE', 'http')
  vi.stubEnv('VITE_API_BASE', B)
  vi.resetModules()
  server.use(
    http.get(`${B}/me`, () => HttpResponse.json({ kind: 'ceo', customerView: false, csrfToken: 'csrf-token-0123456789' })),
    http.get(`${B}/projects`, () => HttpResponse.json(page([project(P1, { title: 'Sunucu Projesi' })]))),
    http.get(`${B}/counters`, () => HttpResponse.json({ questions: 0, approvals: 0, expectations: 0, notifications: 0 })),
    http.get(`${B}/notifications`, () => HttpResponse.json(page([]))),
    ...['approvals', 'decisions', 'expectations', 'issues', 'questions', 'specs', 'audit'].map((r) => http.get(`${B}/${r}`, () => HttpResponse.json(page([])))),
    http.get(`${B}/agents`, () => HttpResponse.json([])),
    http.get(`${B}/projects/:id/:sub`, () => HttpResponse.json([])),
    http.get(`${B}/search`, ({ request }) => {
      const u = new URL(request.url)
      calls.push(u.searchParams)
      if (mode === 'error') return HttpResponse.json({ type: 'urn:tabtab:problem:internal', title: 'x', status: 500, code: 'internal', detail: 'iç' }, { status: 500 })
      if (u.searchParams.get('q') === 'yokboyle') return HttpResponse.json({ items: [], total: 0, counts: {}, capped: false, cappedTypes: [] })
      const t = u.searchParams.get('type')
      const only = t && t.split(',').length < 7 ? t : null // tüm türler (sohbet hariç) = süzgeçsiz
      const items = only ? ALL.filter((h) => only.split(',').includes(h.type)) : ALL
      const off = Number(u.searchParams.get('offset') ?? 0)
      return HttpResponse.json({ items: off ? [] : items, total: off || only ? items.length : 45, counts: { issue: 1, document: 1, chat: 1 }, capped: false, cappedTypes: [] })
    }),
  )
})

function Where() {
  const l = useLocation()
  return <output data-testid="loc">{l.pathname + l.search}</output>
}
async function mount(path: string) {
  const { AppTree } = await import('../../app/App')
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppTree />
      <Where />
    </MemoryRouter>,
  )
}

describe('vurgu ayrıştırma', () => {
  it('[[ ]] arası vurgu, kalan düz metin; eşleşmeyen işaret düz kalır', () => {
    expect(parseMarked('a [[b]] c [[d]]')).toEqual([
      { text: 'a ', hit: false },
      { text: 'b', hit: true },
      { text: ' c ', hit: false },
      { text: 'd', hit: true },
    ])
    expect(parseMarked('x [[ açık')).toEqual([{ text: 'x [[ açık', hit: false }])
  })
})

describe('/ara (http)', () => {
  it('türe göre gruplar ve sayılar; vurgu <mark> içinde özgün yazımla; sohbet mesajı sunucudan gelse de gösterilmez', async () => {
    const { container } = await mount('/ara?q=kullanici')
    const list = await screen.findByRole('listbox', { name: 'Arama sonuçları' })
    expect(within(list).getByRole('region', { name: /İşler, 1 sonuç/ })).toBeTruthy()
    expect(within(list).getByRole('region', { name: /Belgeler/ })).toBeTruthy()
    expect(within(list).queryByRole('region', { name: /Sohbet mesajları/ })).toBeNull()
    const marks = [...container.querySelectorAll('mark.sr-mark')].map((m) => m.textContent)
    expect(marks).toContain('kullanıcı')
    expect(marks).toContain('Kullanıcı')
    expect(container.textContent).not.toContain('[[')
    expect(screen.getByRole('button', { name: /Tümü 2/ })).toBeTruthy()
    expect(calls[0]!.get('q')).toBe('kullanici')
    expect(calls[0]!.get('limit')).toBe('20')
  })

  it('↑↓ ile gezilir, Enter sonucu açar', async () => {
    await mount('/ara?q=kullanici')
    const input = await screen.findByRole('combobox', { name: 'Aranacak metin' })
    await screen.findByRole('listbox')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    await waitFor(() => expect(input.getAttribute('aria-activedescendant')).toBe(`sr-document-${D1}`))
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    await waitFor(() => expect(input.getAttribute('aria-activedescendant')).toBe(`sr-issue-${I1}`))
    fireEvent.submit(input.closest('form')!) // Enter
    await waitFor(() => expect(screen.getByTestId('loc').textContent).toBe(`/isler/${I1}`))
  })

  it('süzgeçler adres çubuğuna ve isteğe yansır; tür sekmesi sunucuya type gönderir', async () => {
    await mount('/ara?q=kullanici')
    await screen.findByRole('listbox')
    fireEvent.change(screen.getByLabelText('Durum'), { target: { value: 'done' } })
    fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: '2026-11-01' } })
    fireEvent.focus(screen.getByRole('combobox', { name: 'Proje' }))
    fireEvent.click(screen.getByRole('option', { name: 'Sunucu Projesi' }))
    fireEvent.click(await screen.findByRole('button', { name: /Belgeler/ }))
    await waitFor(() => {
      const last = calls.at(-1)!
      expect([last.get('status'), last.get('from'), last.get('project'), last.get('type')]).toEqual(['done', '2026-11-01', P1, 'document'])
    })
    expect(screen.getByTestId('loc').textContent).toMatch(/status=done/)
    fireEvent.click(screen.getByRole('button', { name: 'Süzgeçleri temizle' }))
    await waitFor(() => expect(screen.getByTestId('loc').textContent).toBe('/ara?q=kullanici'))
  })

  it('sayfalama: sonraki sayfa offset ister', async () => {
    await mount('/ara?q=kullanici')
    await screen.findByText(/Sayfa 1 \/ 3/)
    fireEvent.click(screen.getByRole('button', { name: 'Sonraki' }))
    await waitFor(() => expect(calls.at(-1)!.get('offset')).toBe('20'))
    expect(screen.getByTestId('loc').textContent).toMatch(/page=2/)
  })

  it('boş sorgu, sonuçsuz, hata ve yeniden deneme durumları', async () => {
    await mount('/ara')
    expect(await screen.findByText('Aramak için yazın')).toBeTruthy()
    fireEvent.change(screen.getByRole('combobox', { name: 'Aranacak metin' }), { target: { value: 'yokboyle' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ara' }))
    expect(await screen.findByText(/için sonuç yok/)).toBeTruthy()
    mode = 'error'
    fireEvent.change(screen.getByRole('combobox', { name: 'Aranacak metin' }), { target: { value: 'baska' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ara' }))
    expect(await screen.findByText('Arama yapılamadı')).toBeTruthy()
    mode = 'ok'
    fireEvent.click(screen.getByRole('button', { name: 'Yeniden dene' }))
    expect(await screen.findByRole('listbox', { name: 'Arama sonuçları' })).toBeTruthy()
  })

  it('palet: "Tümünü gör" satırı ve Shift+Enter /ara?q= adresine götürür', async () => {
    await mount('/')
    await screen.findByRole('button', { name: 'Hesap CEO' })
    fireEvent.keyDown(document, { key: 'k', metaKey: true })
    const input = await screen.findByRole('combobox', { name: 'Komut ara' })
    fireEvent.change(input, { target: { value: 'zebra' } })
    fireEvent.click(await screen.findByRole('option', { name: /Tümünü gör/ }))
    await waitFor(() => expect(screen.getByTestId('loc').textContent).toBe('/ara?q=zebra'))
    fireEvent.keyDown(document, { key: 'k', metaKey: true })
    const again = await screen.findByRole('combobox', { name: 'Komut ara' })
    fireEvent.change(again, { target: { value: 'Kullanıcı girişi' } })
    fireEvent.keyDown(again, { key: 'Enter', shiftKey: true })
    await waitFor(() => expect(screen.getByTestId('loc').textContent).toBe('/ara?q=Kullan%C4%B1c%C4%B1%20giri%C5%9Fi'))
  })
})

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { AT, HASH, P1, page, project, uid } from '../../test/fixtures'
import { diagramOverlay } from '@tabtab/api-contract'
import { overlayView, parseProposal, groupNodes, removeNodes, moveNode, type Draft } from './canvasModel'

vi.setConfig({ testTimeout: 30_000 })

// WP-6: düzenlenebilir tuval (http modu): düzenle + kaydet (If-Match), bağla, işaretle, iğne yanıtı, öneri katmanı, anlatım.
const B = 'http://tabtab.test/api/v1'
const server = setupServer()
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterAll(() => server.close())
afterEach(() => {
  server.resetHandlers()
  vi.unstubAllEnvs()
  sessionStorage.clear()
})

const G1 = uid(72)
const PR1 = uid(73)
const PIN1 = uid(74)
const Q1 = uid(75)

const nodes = [
  { id: 'a', label: 'Başla', kind: 'süreç', status: 'done', x: 0, y: 0 },
  { id: 'b', label: 'Bitir', kind: 'karar', status: null, x: 200, y: 0 },
]
const edges = [{ id: 'e1', source: 'a', target: 'b' }]
const steps = [
  { nodes: ['a'], edges: [], text: 'Önce başlangıç' },
  { nodes: ['b'], edges: ['e1'], text: 'Sonra karar' },
]
const diagram = { id: G1, key: 'SR-DGM1', title: 'Akış', projectId: P1, visibility: 'internal', createdAt: AT, updatedAt: AT, rowVersion: 1, versionN: 1, nodeCount: 2, pendingProposals: 1, bodyHash: HASH, body: { nodes, edges, steps } }
const proposedBody = {
  nodes: [{ ...nodes[0], label: 'Başla!' }, { id: 'c', label: 'Ödeme', kind: 'veri', status: null, x: 100, y: 100 }],
  edges: [{ id: 'e2', source: 'a', target: 'c' }],
  steps: [],
}
const proposal = { id: PR1, recordType: 'diagram', recordId: G1, baseVersion: 1, summary: 'ödeme ekle', status: 'pending', source: 'agent', by: 'writer-agent', at: AT, decidedAt: null, decidedVersion: null, stale: false, body: JSON.stringify(proposedBody) }
const thread = {
  id: PIN1,
  diagramId: G1,
  nodeId: 'a',
  edgeId: null,
  by: 'writer-agent',
  at: AT,
  question: { id: Q1, key: 'SR-S1', title: 'Başlangıç nereden?', status: 'open' },
  messages: [
    { id: uid(80), pinId: PIN1, by: 'ceo', role: 'ceo', text: 'Bence formdan', at: AT },
    { id: uid(81), pinId: PIN1, by: 'writer-agent', role: 'agent', text: '<b>anladım</b>', at: AT },
  ],
}

let patched: { headers: Headers; body: { body: { nodes: Array<{ id: string; label: string }>; edges: unknown[]; steps: unknown[] }; summary?: string } } | undefined
let marked: unknown
let replied: unknown
let accepted: Headers | undefined
let customerView = false

beforeEach(() => {
  patched = marked = replied = accepted = undefined
  customerView = false
  vi.stubEnv('VITE_DATA_SOURCE', 'http')
  vi.stubEnv('VITE_API_BASE', B)
  vi.resetModules()
  server.use(
    http.get(`${B}/me`, () => HttpResponse.json({ kind: 'ceo', customerView, csrfToken: 'csrf-token-0123456789' })),
    http.get(`${B}/projects`, () => HttpResponse.json(page([project(P1, { title: 'Sunucu Projesi' })]))),
    http.get(`${B}/counters`, () => HttpResponse.json({ questions: 0, approvals: 0, expectations: 0, notifications: 0 })),
    http.get(`${B}/notifications`, () => HttpResponse.json(page([]))),
    ...['approvals', 'decisions', 'expectations', 'issues', 'questions', 'specs', 'audit'].map((r) => http.get(`${B}/${r}`, () => HttpResponse.json(page([])))),
    http.get(`${B}/agents`, () => HttpResponse.json([])),
    http.get(`${B}/projects/:id/:sub`, () => HttpResponse.json([])),
    http.get(`${B}/diagrams`, () => HttpResponse.json(page([{ ...diagram, body: undefined, bodyHash: undefined }]))),
    http.get(`${B}/diagrams/${G1}`, () => HttpResponse.json(diagram, { headers: { ETag: `W/"${G1}:1"` } })),
    http.get(`${B}/diagrams/${G1}/versions`, () => HttpResponse.json([{ n: 1, bodyHash: HASH, summary: '', author: 'ceo', source: 'ui', createdAt: AT }])),
    http.get(`${B}/diagrams/${G1}/proposals`, () => HttpResponse.json([proposal])),
    http.get(`${B}/diagrams/${G1}/diff`, () => HttpResponse.json({ from: 1, to: 1, nodes: { added: [], removed: [], changed: [] }, edges: { added: [], removed: [], changed: [] } })),
    http.get(`${B}/diagrams/${G1}/pin-threads`, () => HttpResponse.json([thread])),
    http.get(`${B}/diagrams/${G1}/marks`, () => HttpResponse.json([])),
    http.patch(`${B}/diagrams/${G1}`, async ({ request }) => {
      patched = { headers: request.headers, body: (await request.json()) as NonNullable<typeof patched>['body'] }
      return HttpResponse.json({ ...diagram, rowVersion: 2, versionN: 2, body: patched.body.body }, { headers: { ETag: `W/"${G1}:2"` } })
    }),
    http.post(`${B}/diagrams/${G1}/marks`, async ({ request }) => {
      marked = await request.json()
      return HttpResponse.json({ id: uid(90), diagramId: G1, nodeIds: ['a'], text: 'x', by: 'ceo', at: AT, baseVersion: 1, issueId: uid(91), issueKey: 'SR-7', issueStatus: 'backlog' }, { status: 201 })
    }),
    http.post(`${B}/diagrams/${G1}/pins/${PIN1}/messages`, async ({ request }) => {
      replied = await request.json()
      return HttpResponse.json({ id: uid(92), pinId: PIN1, by: 'ceo', role: 'ceo', text: 'x', at: AT }, { status: 201 })
    }),
    http.post(`${B}/diagrams/${G1}/proposals/${PR1}\\:accept`, ({ request }) => {
      accepted = request.headers
      return HttpResponse.json({ ...diagram, rowVersion: 2, versionN: 2, body: proposedBody }, { headers: { ETag: `W/"${G1}:2"` } })
    }),
  )
})

async function open() {
  const { AppTree } = await import('../../app/App')
  render(
    <MemoryRouter initialEntries={[`/mimari?d=${G1}`]}>
      <AppTree />
    </MemoryRouter>,
  )
  return screen.findByRole('group', { name: /Akış: 2 düğüm, 1 kenar/ })
}
const items = async () => within(await screen.findByRole('region', { name: 'Öğeler' }))

describe('tuval düzenleme (http)', () => {
  it('düğüm ekle, etiketle, iki düğümü bağla, kaydet: PATCH If-Match ile gider ve yeni gövdeyi taşır', async () => {
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'Düğüm ekle' }))
    const label = await screen.findByRole('textbox', { name: 'Düğüm etiketi' })
    fireEvent.change(label, { target: { value: 'Ödeme adımı' } })
    expect(screen.getByText('Kaydedilmemiş değişiklik')).toBeTruthy()
    const list = await items()
    fireEvent.click(list.getByRole('checkbox', { name: 'Ödeme adımı' })) // seçimi kaldır
    fireEvent.click(list.getByRole('checkbox', { name: 'Başla' }))
    fireEvent.click(list.getByRole('checkbox', { name: 'Ödeme adımı' }))
    fireEvent.click(screen.getByRole('button', { name: 'Seçili iki düğümü bağla' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Sürüm notu' }), { target: { value: 'ödeme eklendi' } })
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet (yeni sürüm)' }))
    await waitFor(() => expect(patched).toBeTruthy())
    expect(patched!.headers.get('if-match')).toBe(`W/"${G1}:1"`)
    expect(patched!.body.summary).toBe('ödeme eklendi')
    expect(patched!.body.body.nodes.map((n) => n.label)).toEqual(['Başla', 'Bitir', 'Ödeme adımı'])
    expect(patched!.body.body.edges).toHaveLength(2)
    expect(patched!.body.body.steps).toHaveLength(2) // anlatım adımları kaydederken korunur
  })

  it('not ve grup: grupla çerçeve üretir, kaydedilen gövdede parentId ve shape bulunur', async () => {
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'Not ekle' }))
    const list = await items()
    fireEvent.click(list.getByRole('checkbox', { name: 'Başla' }))
    fireEvent.click(screen.getByRole('button', { name: 'Seçileni grupla' }))
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet (yeni sürüm)' }))
    await waitFor(() => expect(patched).toBeTruthy())
    const ns = patched!.body.body.nodes as unknown as Array<{ id: string; shape?: string; parentId?: string }>
    const grup = ns.find((n) => n.shape === 'grup')!
    expect(grup).toBeTruthy()
    expect(ns.find((n) => n.id === 'a')!.parentId).toBe(grup.id)
    expect(ns.some((n) => n.shape === 'not')).toBe(true)
  })

  it('Vazgeç taslağı geri alır; kaydetmeden önce Kaydet kapalı', async () => {
    await open()
    const save = await screen.findByRole('button', { name: 'Kaydet (yeni sürüm)' })
    expect((save as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Düğüm ekle' }))
    expect((save as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Vazgeç' }))
    expect((screen.getByRole('button', { name: 'Kaydet (yeni sürüm)' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('iğne, işaret, öneri katmanı, anlatım (http)', () => {
  it('iğne konuşması düz metin; CEO yanıtı POST edilir', async () => {
    const { container } = { container: document.body }
    await open()
    const list = await items()
    fireEvent.click(list.getByRole('checkbox', { name: 'Başla' }))
    const t = await screen.findByTestId('pin-thread')
    expect(within(t).getByText('SR-S1')).toBeTruthy()
    expect(within(t).getByText('<b>anladım</b>')).toBeTruthy() // düz metin
    expect(container.querySelector('.b3-msg b')).toBeNull()
    fireEvent.change(within(t).getByRole('textbox', { name: 'Yanıt (SR-S1)' }), { target: { value: 'Formdan olsun' } })
    fireEvent.click(within(t).getByRole('button', { name: 'Yanıtla' }))
    await waitFor(() => expect(replied).toEqual({ text: 'Formdan olsun' }))
  })

  it('CEO işareti: seçili düğümler + istek -> POST /marks', async () => {
    await open()
    const list = await items()
    fireEvent.click(list.getByRole('checkbox', { name: 'Bitir' }))
    const btn = screen.getByRole('button', { name: 'Seçili düğümleri ajana işaretle' }) as HTMLButtonElement
    expect(btn.disabled).toBe(true)
    fireEvent.change(screen.getByRole('textbox', { name: 'İstek metni' }), { target: { value: 'Burada ödeme adımı eksik' } })
    expect(btn.disabled).toBe(false)
    fireEvent.click(btn)
    await waitFor(() => expect(marked).toEqual({ nodeIds: ['b'], text: 'Burada ödeme adımı eksik' }))
  })

  it('öneri katmanı: eklenen/silinen/değişen sayıları ve renk sınıfları; kabul If-Match ile gider', async () => {
    await open()
    const sel = await screen.findByRole('combobox', { name: 'Öneri katmanı' })
    fireEvent.change(sel, { target: { value: PR1 } })
    const box = await screen.findByRole('group', { name: 'Öneri katmanı' })
    expect(within(box).getByText('2 eklenen')).toBeTruthy()
    expect(within(box).getByText('2 silinen')).toBeTruthy()
    expect(within(box).getByText('1 değişen')).toBeTruthy()
    await waitFor(() => expect(document.querySelector('.react-flow__node.ov-added')).toBeTruthy())
    expect(document.querySelector('.react-flow__node.ov-removed')?.textContent).toContain('Bitir')
    expect(document.querySelector('.react-flow__node.ov-changed')?.textContent).toContain('Başla!')
    fireEvent.click(within(box).getByRole('button', { name: /Öneriyi kabul et/ }))
    await waitFor(() => expect(accepted).toBeTruthy())
    expect(accepted!.get('if-match')).toBe(`W/"${G1}:1"`)
  })

  it('anlatım modu: adım adım ilerler, açıklama gösterilir, ilgisiz düğümler soluklaşır', async () => {
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'Anlatım modu' }))
    expect(screen.getByTestId('narration-caption').textContent).toBe('Önce başlangıç')
    await waitFor(() => expect(document.querySelector('.react-flow__node.nar-dim')?.textContent).toContain('Bitir'))
    fireEvent.click(screen.getByRole('button', { name: 'Sonraki adım' }))
    expect(screen.getByTestId('narration-caption').textContent).toBe('Sonra karar')
    expect((screen.getByRole('button', { name: 'Sonraki adım' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Anlatımı kapat' }))
    expect(screen.queryByTestId('narration-caption')).toBeNull()
  })

  it('tam ekran: tüm tuval paneli (araç çubuğu, anlatım) kaplamaya geçer; F ve Esc; mini harita düğmesi', async () => {
    await open()
    const panel = screen.getByTestId('canvas-panel')
    expect(panel.getAttribute('data-fullscreen')).toBe('off')
    fireEvent.click(await screen.findByRole('button', { name: 'Anlatım modu' }))
    fireEvent.click(screen.getByRole('button', { name: 'Tam ekran' }))
    expect(panel.getAttribute('data-fullscreen')).toBe('overlay')
    expect(panel.contains(screen.getByTestId('narration-caption'))).toBe(true)
    expect(panel.contains(screen.getByRole('toolbar', { name: 'Tuval araçları' }))).toBe(true)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(panel.getAttribute('data-fullscreen')).toBe('off')
    fireEvent.keyDown(panel, { key: 'f' })
    expect(panel.getAttribute('data-fullscreen')).toBe('overlay')
    fireEvent.click(screen.getByRole('button', { name: 'Tam ekrandan çık' }))
    expect(panel.getAttribute('data-fullscreen')).toBe('off')
    const mini = screen.getByRole('button', { name: 'Mini haritayı göster/gizle' })
    const was = mini.getAttribute('aria-pressed')
    fireEvent.click(mini)
    expect(mini.getAttribute('aria-pressed')).not.toBe(was)
  })

  it('müşteri görünümü: düzenleme, iğne ve işaret yok; anlatım okunur', async () => {
    customerView = true
    await open()
    await screen.findByRole('button', { name: 'Anlatım modu' })
    expect(screen.queryByRole('button', { name: 'Düğüm ekle' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Öğeler' })).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Öneri katmanı' })).toBeNull()
  })
})

describe('canvasModel', () => {
  const base: Draft = { nodes: nodes as Draft['nodes'], edges, steps }

  it('grup taşınınca çocuklar aynı farkla taşınır; düğüm silinince kenar, çocuk bağı ve adım başvurusu temizlenir', () => {
    const g = groupNodes(base, ['a', 'b'])!
    const moved = moveNode(g.draft, g.id, g.draft.nodes[0]!.x + 10, g.draft.nodes[0]!.y + 5)
    expect(moved.nodes.find((n) => n.id === 'a')).toMatchObject({ x: 10, y: 5 })
    const gone = removeNodes(g.draft, ['b'])
    expect(gone.edges).toEqual([])
    expect(gone.steps[1]).toMatchObject({ nodes: [], edges: [] })
    const noGroup = removeNodes(g.draft, [g.id])
    expect(noGroup.nodes.every((n) => !n.parentId)).toBe(true)
  })

  it('öneri katmanı sunucudaki saf fonksiyonla aynı hesaplanır; bozuk öneri null', () => {
    const p = parseProposal(JSON.stringify(proposedBody))!
    const ov = overlayView(base, p)
    expect(ov.kinds).toEqual(diagramOverlay(base, p))
    expect(ov.kinds.nodes).toEqual({ a: 'changed', c: 'added', b: 'removed' })
    expect(ov.nodes.map((n) => n.id).sort()).toEqual(['a', 'b', 'c'])
    expect(parseProposal('{bozuk')).toBeNull()
    expect(parseProposal(JSON.stringify({ nodes: [], edges: [{ id: 'x', source: 'q', target: 'w' }] }))).toBeNull()
  })
})

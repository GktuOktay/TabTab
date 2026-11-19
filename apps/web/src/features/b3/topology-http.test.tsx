import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { AT, HASH, P1, page, project, uid } from '../../test/fixtures'
import type { DiagramNode } from '@tabtab/domain'
import { addTopoNode, autoEdgeLabel, descendants, orderNodes, patchEdgeTopo, setParent, setTopoProp, setTopoType } from './topoModel'
import type { Draft } from './canvasModel'
import { edgeVisual } from './TopoParts'

vi.setConfig({ testTimeout: 30_000 })

// Topoloji tuvali (http modu): palet, denetçi (düğüm/kenar özellikleri), gösterge, şablon ve compose içe aktarma.
const B = 'http://tabtab.test/api/v1'
const server = setupServer()
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterAll(() => server.close())
afterEach(() => {
  server.resetHandlers()
  vi.unstubAllEnvs()
  sessionStorage.clear()
})

const G1 = uid(172)
const G2 = uid(173)

const nodes = [
  { id: 'z1', label: 'tabtab-net', kind: 'süreç', status: null, x: 0, y: 0, w: 420, h: 200, shape: 'grup', topo: { type: 'network_zone' } },
  { id: 'caddy', label: 'Caddy', kind: 'süreç', status: null, x: 30, y: 50, parentId: 'z1', topo: { type: 'reverse_proxy', props: { image: 'caddy:2.11', port: '443' } } },
  { id: 'srv', label: 'Sunucu', kind: 'süreç', status: null, x: 230, y: 50, parentId: 'z1', topo: { type: 'container', props: { host: '172.30.0.3' } } },
  { id: 'vol', label: 'SQLite hacmi', kind: 'veri', status: null, x: 500, y: 50, topo: { type: 'volume', props: { path: '/data' } } },
]
const edges = [
  { id: 'e1', source: 'caddy', target: 'srv', label: 'HTTP 3000', topo: { protocol: 'HTTP', port: 3000, direction: 'forward', encrypted: false } },
  { id: 'e2', source: 'srv', target: 'vol', label: 'SQLite file', topo: { protocol: 'file', direction: 'forward' } },
]
const diagram = { id: G1, key: 'SR-DGM1', title: 'Sistem', projectId: P1, visibility: 'internal', createdAt: AT, updatedAt: AT, rowVersion: 1, versionN: 1, nodeCount: 4, pendingProposals: 0, bodyHash: HASH, body: { kind: 'topology', nodes, edges, steps: [] } }

let patched: { body: { body: { kind?: string; nodes: Array<{ id: string; label: string; topo?: { type: string; props?: Record<string, string> }; parentId?: string }>; edges: Array<{ id: string; label?: string; topo?: Record<string, unknown> }> } } } | undefined
let fromTemplate: unknown
let fromCompose: unknown
let fromDrawio: unknown

beforeEach(() => {
  patched = fromTemplate = fromCompose = fromDrawio = undefined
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
    http.get(`${B}/diagrams`, () => HttpResponse.json(page([{ ...diagram, body: undefined, bodyHash: undefined }]))),
    http.get(`${B}/diagrams/${G1}`, () => HttpResponse.json(diagram, { headers: { ETag: `W/"${G1}:1"` } })),
    http.get(`${B}/diagrams/${G1}/versions`, () => HttpResponse.json([{ n: 1, bodyHash: HASH, summary: '', author: 'ceo', source: 'ui', createdAt: AT }])),
    http.get(`${B}/diagrams/${G1}/proposals`, () => HttpResponse.json([])),
    http.get(`${B}/diagrams/${G1}/diff`, () => HttpResponse.json({ from: 1, to: 1, nodes: { added: [], removed: [], changed: [] }, edges: { added: [], removed: [], changed: [] } })),
    http.get(`${B}/diagrams/${G1}/pin-threads`, () => HttpResponse.json([])),
    http.get(`${B}/diagrams/${G1}/marks`, () => HttpResponse.json([])),
    http.get(`${B}/diagram-templates`, () => HttpResponse.json([{ id: 'tabtab-topolojisi', name: 'TabTab topolojisi', description: 'd', title: 'TabTab topolojisi' }])),
    http.patch(`${B}/diagrams/${G1}`, async ({ request }) => {
      patched = { body: (await request.json()) as NonNullable<typeof patched>['body'] } as typeof patched
      return HttpResponse.json({ ...diagram, rowVersion: 2, versionN: 2, body: patched!.body.body }, { headers: { ETag: `W/"${G1}:2"` } })
    }),
    http.post(`${B}/diagrams\\:from-template`, async ({ request }) => {
      fromTemplate = await request.json()
      return HttpResponse.json({ ...diagram, id: G2 }, { status: 201 })
    }),
    http.post(`${B}/diagrams\\:from-compose`, async ({ request }) => {
      fromCompose = await request.json()
      return HttpResponse.json({ ...diagram, id: G2 }, { status: 201 })
    }),
    http.post(`${B}/diagrams\\:from-drawio`, async ({ request }) => {
      fromDrawio = await request.json()
      return HttpResponse.json({ ...diagram, id: G2 }, { status: 201 })
    }),
    http.get(`${B}/diagrams/${G2}`, () => HttpResponse.json({ ...diagram, id: G2 })),
    http.get(`${B}/diagrams/${G2}/:sub`, () => HttpResponse.json([])),
  )
})

async function open() {
  const { AppTree } = await import('../../app/App')
  render(
    <MemoryRouter initialEntries={[`/mimari?d=${G1}`]}>
      <AppTree />
    </MemoryRouter>,
  )
  return screen.findByRole('group', { name: /Sistem: 4 düğüm, 2 kenar/ })
}
const items = async () => within(await screen.findByRole('region', { name: 'Öğeler' }))

describe('topoloji tuvali (http)', () => {
  it('palet, gösterge ve tipli düğümler çizilir; müşteri görünümü dışında araçlar var', async () => {
    await open()
    const palette = await screen.findByRole('group', { name: 'Topoloji paleti' })
    for (const n of ['Sunucu', 'Sanal makine', 'Kapsayıcı', 'Veritabanı', 'Hacim', 'Ters vekil', 'Dış servis', 'Kullanıcı', 'Cihaz', 'Ajan', 'Kuyruk / iş', 'Ağ', 'Ağ bölgesi', 'Güven sınırı', 'Ortam']) {
      expect(within(palette).getByRole('button', { name: `${n} ekle` })).toBeTruthy()
    }
    const legend = screen.getByRole('region', { name: 'Gösterge' })
    expect(legend.textContent).toContain('Şifreli bağlantı (düz çizgi)')
    expect(legend.textContent).toContain('Şifresiz bağlantı (kesik çizgi)')
    expect(document.querySelector('.react-flow__node.tn-reverse_proxy')?.textContent).toContain('Caddy')
    expect(document.querySelector('.react-flow__node.tz-network_zone')?.textContent).toContain('tabtab-net')
  })

  it('palet: seçili bölgenin içine tipli düğüm ekler; denetçiden adres düzenlenir; kaydet kind ve topo taşır', async () => {
    await open()
    ;(await items()).getByRole('checkbox', { name: /^tabtab-net/ }).click()
    fireEvent.click(await screen.findByRole('button', { name: 'Veritabanı ekle' }))
    const host = await screen.findByRole('textbox', { name: 'Özellik: Adres' })
    fireEvent.change(host, { target: { value: '10.0.0.9' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Özellik: Port' }), { target: { value: '5432' } })
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet (yeni sürüm)' }))
    await waitFor(() => expect(patched).toBeDefined())
    const b = patched!.body.body
    expect(b.kind).toBe('topology')
    const db = b.nodes.find((n) => n.topo?.type === 'database')!
    expect(db).toMatchObject({ parentId: 'z1', topo: { type: 'database', props: { host: '10.0.0.9', port: '5432' } } })
    expect(b.nodes.findIndex((n) => n.id === 'z1')).toBeLessThan(b.nodes.findIndex((n) => n.id === db.id))
  })

  it('kenar denetçisi: protokol/port etiketi üretir, şifreli bayrağı ve yön kaydedilir', async () => {
    await open()
    ;(await items()).getByRole('checkbox', { name: /Sunucu → SQLite hacmi/ }).click()
    fireEvent.change(await screen.findByRole('textbox', { name: 'Protokol' }), { target: { value: 'HTTPS' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Port' }), { target: { value: '443' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Şifreli' }))
    fireEvent.change(screen.getByRole('combobox', { name: 'Yön' }), { target: { value: 'both' } })
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet (yeni sürüm)' }))
    await waitFor(() => expect(patched).toBeDefined())
    const e = patched!.body.body.edges.find((x) => x.id === 'e2')!
    expect(e.topo).toEqual({ protocol: 'HTTPS', port: 443, direction: 'both', encrypted: true })
  })

  it('Yeni topoloji: şablondan ve compose YAML metninden oluşturur (CEO)', async () => {
    await open()
    fireEvent.click(await screen.findByRole('button', { name: /Yeni topoloji/ }))
    const form = await screen.findByRole('region', { name: 'Yeni topoloji' })
    await within(form).findByRole('option', { name: 'TabTab topolojisi' })
    fireEvent.click(within(form).getByRole('button', { name: 'Şablondan oluştur' }))
    await waitFor(() => expect(fromTemplate).toEqual({ projectId: P1, templateId: 'tabtab-topolojisi' }))

    fireEvent.click(await screen.findByRole('button', { name: /Yeni topoloji/ }))
    const form2 = await screen.findByRole('region', { name: 'Yeni topoloji' })
    fireEvent.change(within(form2).getByRole('textbox', { name: 'Compose YAML' }), { target: { value: 'services:\n  caddy:\n    image: caddy\n' } })
    fireEvent.click(within(form2).getByRole('button', { name: "Compose'tan içe aktar" }))
    await waitFor(() => expect(fromCompose).toEqual({ projectId: P1, yaml: 'services:\n  caddy:\n    image: caddy\n' }))
  })
})

describe('draw.io içe aktarma ve dışa aktarma (WP-19)', () => {
  it('.drawio dosyası metin olarak sunucuya gider; dosya adı başlık olur', async () => {
    await open()
    fireEvent.click(await screen.findByRole('button', { name: /Yeni topoloji/ }))
    const form = await screen.findByRole('region', { name: 'Yeni topoloji' })
    const xml = '<mxfile><diagram><mxGraphModel><root/></mxGraphModel></diagram></mxfile>'
    fireEvent.change(within(form).getByLabelText('draw.io dosyası'), { target: { files: [new File([xml], 'akis.drawio', { type: 'application/xml' })] } })
    await waitFor(() => expect(fromDrawio).toEqual({ projectId: P1, xml, title: 'akis' }))
  })

  it('tuval araç çubuğunda SVG/PNG/JSON dışa aktarma düğmeleri var; SVG indirir', async () => {
    await open()
    const saved: Array<[string, string]> = []
    const orig = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      saved.push([this.href.slice(0, 26), this.download])
    }
    try {
      expect(screen.getByRole('button', { name: 'PNG dışa aktar' })).toBeTruthy()
      expect(screen.getByRole('button', { name: 'JSON dışa aktar' })).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'SVG dışa aktar' }))
      await waitFor(() => expect(saved).toEqual([['data:image/svg+xml;base64,', 'sistem.svg']]))
    } finally {
      HTMLAnchorElement.prototype.click = orig
    }
  })
})

describe('topoModel (saf)', () => {
  it('kenar görünümü: şifreli düz, şifresiz kesik çizgi; yön okları', () => {
    expect(edgeVisual({ encrypted: true })).toMatchObject({ className: 'te-enc' })
    expect(edgeVisual({ encrypted: true }).style).toBeUndefined()
    expect(edgeVisual({ encrypted: false })).toMatchObject({ className: 'te-plain', style: { strokeDasharray: '6 4' } })
    expect(edgeVisual({ direction: 'both' }).markerStart).toBeDefined()
    expect(edgeVisual({ direction: 'none' }).markerEnd).toBeUndefined()
    expect(edgeVisual(undefined).markerEnd).toBeDefined()
  })

  const base = (): Draft => ({
    nodes: [
      { id: 'z', label: 'Z', kind: 'süreç', status: null, x: 0, y: 0, shape: 'grup', w: 300, h: 200, topo: { type: 'trust_boundary' } },
      { id: 'a', label: 'A', kind: 'süreç', status: null, x: 10, y: 10, topo: { type: 'server' } },
    ] as DiagramNode[],
    edges: [{ id: 'e', source: 'a', target: 'a2', label: 'HTTP 80', topo: { protocol: 'HTTP', port: 80 } }],
    steps: [],
  })

  it('bölge içi ekleme mutlak konum ve ebeveyn verir; bölge türü yalnız bölge türüne değişir', () => {
    const { draft, id } = addTopoNode(base(), 'database', { x: 0, y: 0 }, base().nodes[0])
    const n = draft.nodes.find((x) => x.id === id)!
    expect(n).toMatchObject({ parentId: 'z', kind: 'veri', topo: { type: 'database' } })
    expect(n.x).toBeGreaterThan(0)
    expect(setTopoType(draft, id, 'trust_boundary').nodes.find((x) => x.id === id)!.topo!.type).toBe('database')
    expect(setTopoType(draft, 'z', 'environment').nodes[0]!.topo!.type).toBe('environment')
    expect(setTopoType(draft, 'z', 'server').nodes[0]!.topo!.type).toBe('trust_boundary')
  })

  it('setParent: döngü ve grup olmayan ebeveyn reddedilir; ebeveyn çocuktan önce sıralanır; boş özellik silinir', () => {
    const d = base()
    const inZone = setParent(d, 'a', 'z')
    expect(inZone.nodes.map((n) => n.id)).toEqual(['z', 'a'])
    expect(setParent(inZone, 'z', 'a')).toBe(inZone) // a grup değil
    expect(descendants(inZone.nodes, 'z')).toEqual(new Set(['a']))
    expect(orderNodes([{ ...d.nodes[1]!, parentId: 'z' }, d.nodes[0]!]).map((n) => n.id)).toEqual(['z', 'a'])
    const p = setTopoProp(d, 'a', 'host', '1.2.3.4')
    expect(p.nodes[1]!.topo!.props).toEqual({ host: '1.2.3.4' })
    expect(setTopoProp(p, 'a', 'host', '').nodes[1]!.topo).toEqual({ type: 'server' })
  })

  it('patchEdgeTopo: etiket otomatikse protokol/porttan yenilenir, elle yazılmışsa korunur', () => {
    const d = base()
    expect(autoEdgeLabel({ protocol: 'HTTPS', port: 443 })).toBe('HTTPS 443')
    const a = patchEdgeTopo(d, 'e', { protocol: 'HTTPS', port: 443 })
    expect(a.edges[0]!.label).toBe('HTTPS 443')
    const manual = { ...a, edges: [{ ...a.edges[0]!, label: 'MCP /mcp' }] }
    expect(patchEdgeTopo(manual, 'e', { port: 8443 }).edges[0]!.label).toBe('MCP /mcp')
    expect(patchEdgeTopo(a, 'e', { encrypted: false }).edges[0]!.topo).toEqual({ protocol: 'HTTPS', port: 443, encrypted: false })
  })
})

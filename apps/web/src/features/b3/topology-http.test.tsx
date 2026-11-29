import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { AT, HASH, P1, page, project, uid } from '../../test/fixtures'
import type { DiagramNode } from '@tabtab/domain'
import { addTopoNode, autoEdgeLabel, descendants, orderNodes, patchEdgeTopo, setParent, setTopoProp, setTopoType } from './topoModel'
import type { Draft } from './canvasModel'
import { edgeVisual } from './topoVisual'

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


beforeEach(() => {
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

describe('topoloji tuvali (http)', () => {
  it('gösterge ve tipli düğümler çizilir; palet ve denetçi (düzenleme araçları) yok', async () => {
    await open()
    await screen.findByRole('region', { name: 'Gösterge' })
    expect(screen.queryByRole('group', { name: 'Topoloji paleti' })).toBeNull()
    const legend = screen.getByRole('region', { name: 'Gösterge' })
    expect(legend.textContent).toContain('Şifreli bağlantı (düz çizgi)')
    expect(legend.textContent).toContain('Şifresiz bağlantı (kesik çizgi)')
    expect(document.querySelector('.react-flow__node.tn-reverse_proxy')?.textContent).toContain('Caddy')
    expect(document.querySelector('.react-flow__node.tz-network_zone')?.textContent).toContain('tabtab-net')
  })

})

describe('draw.io içe aktarma ve dışa aktarma (WP-19)', () => {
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

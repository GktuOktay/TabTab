import { DiagramBody } from '@tabtab/api-contract'
import { describe, expect, it } from 'vitest'
import type { Draft } from './canvasModel'
import { diagramToJson, diagramToSvg, exportName } from './exportDiagram'

const draft: Draft = {
  nodes: [
    { id: 'g', label: 'Sınır', kind: 'süreç', status: null, x: 0, y: 0, shape: 'grup', w: 400, h: 200 },
    { id: 'a', label: 'Web <script>alert(1)</script> & API', kind: 'süreç', status: null, x: 20, y: 40, parentId: 'g' },
    { id: 'b', label: 'Veritabanı', kind: 'veri', status: null, x: 220, y: 40, parentId: 'g' },
    { id: 'c', label: 'Dış', kind: 'dış', status: null, x: 500, y: 40 },
  ],
  edges: [
    { id: 'e1', source: 'a', target: 'b', label: 'SQL' },
    { id: 'e2', source: 'b', target: 'c' },
  ],
  steps: [],
}

describe('diyagram dışa aktarma (F-58)', () => {
  it('SVG: etiketler kaçışlı, betik yok, düğüm ve kenarlar çizilir', () => {
    const svg = diagramToSvg(draft, 'Sistem <x>')
    expect(svg.startsWith('<svg')).toBe(true)
    expect(svg).not.toMatch(/<script/i)
    expect(svg).toContain('Web &lt;script&gt;')
    expect(svg).toContain('marker-end="url(#arr)"')
    expect((svg.match(/<line /g) ?? []).length).toBe(2)
    expect(svg).toContain('SQL')
  })

  it('boş tuval de geçerli SVG üretir', () => {
    expect(diagramToSvg({ nodes: [], edges: [] })).toContain('viewBox="0 0 200 100"')
  })

  it('JSON: DiagramBody olarak yeniden içe aktarılabilir', () => {
    const r = DiagramBody.safeParse(JSON.parse(diagramToJson(draft)))
    expect(r.success).toBe(true)
  })

  it('dosya adı', () => {
    expect(exportName('Sistem Bağlamı (C4)')).toBe('sistem-baglam-c4')
    expect(exportName('???')).toBe('diyagram')
  })
})

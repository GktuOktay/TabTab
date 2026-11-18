import { describe, expect, it } from 'vitest'
import { diagrams } from './seed/diagrams'
import { directionOf, parseMermaid, toMermaid } from './mermaid'

const ok = (t: string, prev?: Parameters<typeof parseMermaid>[1]) => {
  const r = parseMermaid(t, prev)
  if (!r.ok) throw new Error(r.error)
  return r
}

describe('parseMermaid', () => {
  it('düğüm biçimlerini ve okları ayrıştırır', () => {
    const r = ok('flowchart LR\n  a[Süreç] --> b{Karar?}\n  b -- evet --> c([Dış])\n  b -->|hayır| d[(Veri)]\n  c --> d')
    expect(r.nodes.map((n) => [n.id, n.label, n.kind])).toEqual([
      ['a', 'Süreç', 'süreç'],
      ['b', 'Karar?', 'karar'],
      ['c', 'Dış', 'dış'],
      ['d', 'Veri', 'veri'],
    ])
    expect(r.edges.map((e) => [e.id, e.label])).toEqual([
      ['a-b', undefined],
      ['b-c', 'evet'],
      ['b-d', 'hayır'],
      ['c-d', undefined],
    ])
  })

  it('zincir, noktalı virgül, yorum ve yalın düğüm adını destekler', () => {
    const r = ok('graph TD\n  %% not\n  a --> b --> c; c --> a\n  z')
    expect(r.edges.map((e) => e.id)).toEqual(['a-b', 'b-c', 'c-a'])
    expect(r.nodes.find((n) => n.id === 'z')?.label).toBe('z')
    expect(r.direction).toBe('TD')
  })

  it('aynı çift için ikinci kenara sonek verir', () => {
    expect(ok('flowchart LR\n a --> b\n a -- yedek --> b').edges.map((e) => e.id)).toEqual(['a-b', 'a-b-2'])
  })

  it('önceki grafın konum, durum ve bağlı işini korur; yeni düğümü yerleştirir', () => {
    const prev = { nodes: [{ id: 'a', label: 'Eski', kind: 'süreç' as const, status: 'done' as const, x: 55, y: 66, issueKey: 'SRI-1' }] }
    const r = ok('flowchart LR\n a[Yeni ad] --> b[İkinci]', prev)
    expect(r.nodes[0]).toMatchObject({ label: 'Yeni ad', x: 55, y: 66, status: 'done', issueKey: 'SRI-1' })
    expect(r.nodes[1].x).toBeGreaterThan(0)
  })

  it('desteklenmeyen sözdizimini satır numarasıyla reddeder', () => {
    const cases: Array<[string, RegExp]> = [
      ['sequenceDiagram\n A->>B: hi', /Yalnız "flowchart"/],
      ['flowchart LR\n a --> b\n subgraph x', /Satır 3.*subgraph/],
      ['flowchart LR\n a -.-> b', /Satır 2.*ok biçimi/],
      ['flowchart LR\n a ==> b', /ok biçimi/],
      ['flowchart LR\n a[açık --> b', /kapanmamış/],
      ['flowchart LR\n a -->', /hedef düğüm eksik/],
      ['a --> b', /İlk satır/],
      ['flowchart LR\n 1a --> b', /Düğüm adı/],
      ['flowchart LR\n style a fill:#f9f', /Satır 2/],
      ['', /Boş kod/],
      ['flowchart LR', /hiç düğüm yok/],
    ]
    for (const [text, re] of cases) {
      const r = parseMermaid(text)
      expect(r.ok, text).toBe(false)
      if (!r.ok) expect(r.error, text).toMatch(re)
    }
  })

  it('tohumdaki her diyagramın mermaid metni kendi düğüm/kenar JSON\'uyla uyuşur', () => {
    for (const d of diagrams) {
      const r = ok(d.mermaid!)
      expect(r.nodes.map((n) => [n.id, n.label, n.kind]).sort(), d.id).toEqual(d.nodes.map((n) => [n.id, n.label, n.kind]).sort())
      expect(r.edges.map((e) => [e.id, e.label]).sort(), d.id).toEqual(d.edges.map((e) => [e.id, e.label]).sort())
    }
  })

  it('toMermaid üretilen metin yeniden ayrıştırılınca aynı grafı verir', () => {
    for (const d of diagrams) {
      const text = toMermaid(d.nodes, d.edges, 'LR')
      const r = ok(text)
      expect(r.nodes.map((n) => [n.id, n.label, n.kind]).sort(), d.id).toEqual(d.nodes.map((n) => [n.id, n.label, n.kind]).sort())
      expect(r.edges.map((e) => e.id).sort()).toEqual(d.edges.map((e) => e.id).sort())
    }
    expect(directionOf('flowchart TB\n a-->b')).toBe('TD')
    expect(directionOf(undefined)).toBe('LR')
  })
})

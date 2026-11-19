// Topoloji için basit katmanlı yerleşim (dagre benzeri, bağımlılıksız): bölgeler içte, sonra üst düzeyde yerleştirilir.
// Saf fonksiyon: aynı girdi aynı konumları verir (sürüm farkı gürültüsüz).

export interface LayoutNode {
  id: string
  parentId?: string
  /** Bölge (içindekilere göre boyutlanır). */
  zone?: boolean
  w?: number
  h?: number
}
export interface Placed {
  x: number
  y: number
  w: number
  h: number
}

export const TOPO_NODE_W = 170
export const TOPO_NODE_H = 56
const GAP_X = 80
const GAP_Y = 36
const PAD = 28
const HEAD = 36

interface Box {
  id: string
  w: number
  h: number
}

/** Kenarları yönlü çevrimsiz yapar (DFS ile geri kenarları atar), en uzun yol sırası ile sütunlara böler. */
function layered(items: Box[], edges: Array<[string, string]>): { pos: Map<string, { x: number; y: number }>; w: number; h: number } {
  const ids = new Set(items.map((i) => i.id))
  const out = new Map<string, string[]>()
  for (const [a, b] of edges) if (a !== b && ids.has(a) && ids.has(b)) out.set(a, [...(out.get(a) ?? []), b])
  const state = new Map<string, 1 | 2>()
  const dag = new Map<string, string[]>()
  const visit = (u: string): void => {
    state.set(u, 1)
    for (const v of out.get(u) ?? []) {
      if (state.get(v) === 1) continue // geri kenar
      dag.set(u, [...(dag.get(u) ?? []), v])
      if (!state.has(v)) visit(v)
    }
    state.set(u, 2)
  }
  for (const i of items) if (!state.has(i.id)) visit(i.id)
  const rank = new Map(items.map((i) => [i.id, 0]))
  // Topolojik sıra: DFS bitiş sırasının tersi
  const order: string[] = []
  const seen = new Set<string>()
  const post = (u: string): void => {
    seen.add(u)
    for (const v of dag.get(u) ?? []) if (!seen.has(v)) post(v)
    order.push(u)
  }
  for (const i of items) if (!seen.has(i.id)) post(i.id)
  order.reverse()
  for (const u of order) for (const v of dag.get(u) ?? []) rank.set(v, Math.max(rank.get(v) ?? 0, (rank.get(u) ?? 0) + 1))

  const cols = new Map<number, Box[]>()
  for (const i of items) cols.set(rank.get(i.id) ?? 0, [...(cols.get(rank.get(i.id) ?? 0) ?? []), i])
  const keys = [...cols.keys()].sort((a, b) => a - b)
  const colH = (c: Box[]): number => c.reduce((s, i) => s + i.h, 0) + GAP_Y * Math.max(0, c.length - 1)
  const maxH = Math.max(0, ...keys.map((k) => colH(cols.get(k)!)))
  const pos = new Map<string, { x: number; y: number }>()
  let x = 0
  for (const k of keys) {
    const c = cols.get(k)!
    let y = (maxH - colH(c)) / 2
    for (const i of c) {
      pos.set(i.id, { x, y })
      y += i.h + GAP_Y
    }
    x += Math.max(...c.map((i) => i.w)) + GAP_X
  }
  return { pos, w: Math.max(0, x - GAP_X), h: maxH }
}

export function layoutTopology(nodes: LayoutNode[], edges: Array<{ source: string; target: string }>): Map<string, Placed> {
  const byParent = new Map<string, LayoutNode[]>()
  const parentOf = new Map<string, string>()
  for (const n of nodes) {
    const k = n.parentId ?? ''
    byParent.set(k, [...(byParent.get(k) ?? []), n])
    parentOf.set(n.id, k)
  }
  const size = new Map<string, { w: number; h: number }>()
  const rel = new Map<string, { x: number; y: number }>()
  /** Düğümün, `container` altındaki doğrudan çocuk atası. */
  const lift = (id: string, container: string): string | null => {
    let cur = id
    for (let guard = 0; guard < 64; guard++) {
      const p = parentOf.get(cur)
      if (p === undefined) return null
      if (p === container) return cur
      if (p === '') return null
      cur = p
    }
    return null
  }
  const build = (container: string): { w: number; h: number } => {
    const kids = byParent.get(container) ?? []
    for (const k of kids) {
      if (k.zone) {
        const inner = build(k.id)
        size.set(k.id, { w: Math.max(TOPO_NODE_W, inner.w) + PAD * 2, h: Math.max(TOPO_NODE_H, inner.h) + PAD + HEAD })
      } else size.set(k.id, { w: k.w ?? TOPO_NODE_W, h: k.h ?? TOPO_NODE_H })
    }
    const es: Array<[string, string]> = []
    for (const e of edges) {
      const a = lift(e.source, container)
      const b = lift(e.target, container)
      if (a && b && a !== b) es.push([a, b])
    }
    const r = layered(
      kids.map((k) => ({ id: k.id, ...size.get(k.id)! })),
      es,
    )
    for (const [id, p] of r.pos) rel.set(id, p)
    return { w: r.w, h: r.h }
  }
  build('')
  const out = new Map<string, Placed>()
  const place = (container: string, ox: number, oy: number): void => {
    for (const k of byParent.get(container) ?? []) {
      const p = rel.get(k.id)!
      const s = size.get(k.id)!
      const x = Math.round(ox + p.x)
      const y = Math.round(oy + p.y)
      out.set(k.id, { x, y, w: s.w, h: s.h })
      if (k.zone) place(k.id, x + PAD, y + HEAD)
    }
  }
  place('', 0, 0)
  return out
}

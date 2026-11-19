import type { DiagramEdge, DiagramNode, TopoEdgeInfo, TopoNodeInfo, TopoType } from '@tabtab/domain'
import { newId, type Draft } from './canvasModel'

// Topoloji (sistem haritası) modeli: düğüm/bölge türleri, tipli özellikler ve saf düzenleme işlemleri. Görsel eşleme `TopoParts.tsx`te.

export const TOPO_NODE_TYPES = ['server', 'vm', 'container', 'database', 'volume', 'reverse_proxy', 'external_service', 'user', 'device', 'agent', 'queue', 'network'] as const
export const TOPO_ZONE_TYPES = ['network_zone', 'trust_boundary', 'environment'] as const

export const TOPO_LABEL: Record<TopoType, string> = {
  server: 'Sunucu',
  vm: 'Sanal makine',
  container: 'Kapsayıcı',
  database: 'Veritabanı',
  volume: 'Hacim',
  reverse_proxy: 'Ters vekil',
  external_service: 'Dış servis',
  user: 'Kullanıcı',
  device: 'Cihaz',
  agent: 'Ajan',
  queue: 'Kuyruk / iş',
  network: 'Ağ',
  network_zone: 'Ağ bölgesi',
  trust_boundary: 'Güven sınırı',
  environment: 'Ortam',
}

export const isZoneType = (t: TopoType): boolean => (TOPO_ZONE_TYPES as readonly string[]).includes(t)
export const isTopologyDraft = (d: Pick<Draft, 'nodes'>, kind?: string): boolean => kind === 'topology' || d.nodes.some((n) => n.topo)

export const PROP_FIELDS = [
  ['host', 'Adres'],
  ['port', 'Port'],
  ['image', 'İmaj'],
  ['os', 'İşletim sistemi'],
  ['path', 'Yol'],
  ['env', 'Ortam'],
  ['note', 'Not'],
] as const
export type PropKey = (typeof PROP_FIELDS)[number][0] | 'variant'

const kindFor = (t: TopoType): DiagramNode['kind'] => (t === 'database' || t === 'volume' ? 'veri' : t === 'external_service' || t === 'user' || t === 'device' ? 'dış' : 'süreç')

/** Düğüm sırası: ebeveyn her zaman çocuğundan önce (xyflow şartı). */
export function orderNodes(nodes: DiagramNode[]): DiagramNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const depth = (n: DiagramNode): number => {
    let d = 0
    for (let cur: DiagramNode | undefined = n; cur?.parentId && d < 64; cur = byId.get(cur.parentId)) d++
    return d
  }
  return nodes.map((n, i) => ({ n, i, d: depth(n) })).sort((a, b) => a.d - b.d || a.i - b.i).map((x) => x.n)
}

export function descendants(nodes: DiagramNode[], id: string): Set<string> {
  const out = new Set<string>()
  let grew = true
  while (grew) {
    grew = false
    for (const n of nodes) {
      if (!n.parentId || out.has(n.id) || !(n.parentId === id || out.has(n.parentId))) continue
      out.add(n.id)
      grew = true
    }
  }
  return out
}

/** Paletten düğüm/bölge ekler. `parent` verilirse (seçili bölge) içine, mutlak konumla yerleşir. */
export function addTopoNode(d: Draft, type: TopoType, at: { x: number; y: number }, parent?: DiagramNode): { draft: Draft; id: string } {
  const id = newId(isZoneType(type) ? 'zone' : 'tp')
  const zone = isZoneType(type)
  const label = TOPO_LABEL[type]
  const pos = parent ? { x: parent.x + 28, y: parent.y + 48 } : at
  const node: DiagramNode = {
    id,
    label: zone ? `Yeni ${label.toLowerCase()}` : label,
    kind: kindFor(type),
    status: null,
    x: pos.x,
    y: pos.y,
    ...(zone ? { shape: 'grup' as const, w: 360, h: 220 } : {}),
    ...(parent ? { parentId: parent.id } : {}),
    topo: { type, ...(type === 'device' ? { props: { variant: 'phone' } } : {}) },
  }
  return { draft: { ...d, nodes: orderNodes([...d.nodes, node]) }, id }
}

export function setTopoType(d: Draft, id: string, type: TopoType): Draft {
  return {
    ...d,
    nodes: d.nodes.map((n) => {
      if (n.id !== id || !n.topo || isZoneType(n.topo.type) !== isZoneType(type)) return n
      return { ...n, kind: kindFor(type), topo: { ...n.topo, type } }
    }),
  }
}

export function setTopoProp(d: Draft, id: string, key: PropKey, value: string): Draft {
  return {
    ...d,
    nodes: d.nodes.map((n) => {
      if (n.id !== id || !n.topo) return n
      const { [key]: _old, ...rest } = n.topo.props ?? {}
      void _old
      const props = value ? { ...rest, [key]: value } : rest
      const topo: TopoNodeInfo = { type: n.topo.type, ...(Object.keys(props).length ? { props } : {}) }
      return { ...n, topo }
    }),
  }
}

/** Düğümü bir bölgenin içine (ya da dışarı) taşır; konum mutlak kalır. Kendi torunlarına taşınamaz. */
export function setParent(d: Draft, id: string, parentId: string | null): Draft {
  const bad = descendants(d.nodes, id)
  if (parentId !== null && (parentId === id || bad.has(parentId) || d.nodes.find((n) => n.id === parentId)?.shape !== 'grup')) return d
  const nodes = d.nodes.map((n) => {
    if (n.id !== id) return n
    const { parentId: _p, ...rest } = n
    void _p
    return parentId ? { ...rest, parentId } : rest
  })
  return { ...d, nodes: orderNodes(nodes) }
}

export const autoEdgeLabel = (t?: TopoEdgeInfo): string => [t?.protocol, t?.port !== undefined ? String(t.port) : ''].filter(Boolean).join(' ')

/** Kenar topolojisi güncelle; etiket boşsa ya da eski otomatik etikete eşitse yeni protokol/porttan yeniden üretilir. */
export function patchEdgeTopo(d: Draft, id: string, patch: Partial<TopoEdgeInfo>): Draft {
  return {
    ...d,
    edges: d.edges.map((e): DiagramEdge => {
      if (e.id !== id) return e
      const next: TopoEdgeInfo = { ...(e.topo ?? {}), ...patch }
      for (const k of Object.keys(next) as Array<keyof TopoEdgeInfo>) if (next[k] === undefined || next[k] === '') delete next[k]
      const wasAuto = !e.label || e.label === autoEdgeLabel(e.topo)
      const label = wasAuto ? autoEdgeLabel(next) : e.label
      const { label: _l, topo: _t, ...rest } = e
      void _l
      void _t
      return { ...rest, ...(label ? { label } : {}), ...(Object.keys(next).length ? { topo: next } : {}) }
    }),
  }
}


import type { z } from 'zod'
import type { DiagramBody, TopoTypeT } from '@tabtab/api-contract'
import { layoutTopology } from './topology-layout.js'
import { FLOW_TEMPLATES } from './flow-templates.js'

// Topoloji şablonları (sunucuda sabit): "TabTab topolojisi" (kendi sistemimiz) ve boş topoloji. Konumlar yerleşim algoritmasıyla üretilir.

type Body = z.infer<typeof DiagramBody>
type Props = Partial<Record<'host' | 'port' | 'image' | 'os' | 'path' | 'env' | 'variant' | 'note', string>>

interface N {
  id: string
  label: string
  type: TopoTypeT
  parent?: string
  props?: Props
}
interface E {
  s: string
  t: string
  label: string
  protocol?: string
  port?: number
  direction?: 'forward' | 'both' | 'none'
  encrypted?: boolean
}

const isZone = (t: TopoTypeT): boolean => t === 'network_zone' || t === 'trust_boundary' || t === 'environment'
const kindOf = (t: TopoTypeT): Body['nodes'][number]['kind'] => (t === 'database' || t === 'volume' ? 'veri' : t === 'external_service' || t === 'user' || t === 'device' ? 'dış' : 'süreç')

export function buildTopology(ns: N[], es: E[]): Body {
  const edges = es.map((e, i) => ({
    id: `e${i + 1}`,
    source: e.s,
    target: e.t,
    label: e.label,
    topo: { ...(e.protocol ? { protocol: e.protocol } : {}), ...(e.port !== undefined ? { port: e.port } : {}), direction: e.direction ?? 'forward', ...(e.encrypted !== undefined ? { encrypted: e.encrypted } : {}) },
  }))
  const placed = layoutTopology(
    ns.map((n) => ({ id: n.id, ...(n.parent ? { parentId: n.parent } : {}), ...(isZone(n.type) ? { zone: true } : {}) })),
    edges,
  )
  const nodes = ns.map((n) => {
    const p = placed.get(n.id)!
    return {
      id: n.id,
      label: n.label,
      kind: kindOf(n.type),
      status: null,
      x: p.x,
      y: p.y,
      ...(isZone(n.type) ? { shape: 'grup' as const, w: Math.min(5000, p.w), h: Math.min(5000, p.h) } : {}),
      ...(n.parent ? { parentId: n.parent } : {}),
      topo: { type: n.type, ...(n.props ? { props: n.props } : {}) },
    }
  })
  nodes.sort((a, b) => Number(b.shape === 'grup') - Number(a.shape === 'grup'))
  return { kind: 'topology', nodes, edges, steps: [] }
}

export function tabtabTopology(): Body {
  const ns: N[] = [
    { id: 'env-prod', label: 'Üretim (ev ağı)', type: 'environment' },
    { id: 'phone', label: 'CEO telefonu', type: 'device', props: { variant: 'phone', note: 'Passkey ile imza' } },
    { id: 'tb-ceo', label: 'macOS: CEO kullanıcısı', type: 'trust_boundary', parent: 'env-prod' },
    { id: 'browser', label: 'CEO tarayıcısı', type: 'user', parent: 'tb-ceo', props: { note: 'tek insan kullanıcı' } },
    { id: 'tb-vm', label: 'Colima VM', type: 'trust_boundary', parent: 'env-prod', props: { os: 'Linux (Lima)' } },
    { id: 'net', label: 'tabtab-net (172.30.0.0/24)', type: 'network_zone', parent: 'tb-vm' },
    { id: 'caddy', label: 'Caddy', type: 'reverse_proxy', parent: 'net', props: { image: 'caddy:2.11', host: '172.30.0.2', port: '443' } },
    { id: 'server', label: 'TabTab sunucusu', type: 'container', parent: 'net', props: { image: 'tabtab', host: '172.30.0.3', port: '3000', note: 'Fastify, kullanıcı 10001' } },
    { id: 'sqlite', label: 'SQLite hacmi', type: 'volume', parent: 'tb-vm', props: { path: '/data', note: 'WAL, VM diski' } },
    { id: 'backups', label: 'Yedek hacmi', type: 'volume', parent: 'tb-vm', props: { path: '/backups', note: 'age ile şifreli' } },
    { id: 'tb-agent', label: 'macOS: tabtab-agent kullanıcısı', type: 'trust_boundary', parent: 'env-prod' },
    { id: 'runner', label: 'Runner', type: 'agent', parent: 'tb-agent', props: { note: 'iş çalıştırıcı' } },
    { id: 'claude', label: 'Ajan oturumu', type: 'agent', parent: 'tb-agent', props: { note: 'MCP istemcisi' } },
    { id: 'tb-host', label: 'macOS: ana makine dizinleri', type: 'trust_boundary', parent: 'env-prod' },
    { id: 'spool', label: 'anchor-spool', type: 'volume', parent: 'tb-host', props: { path: '/Library/TabTab/anchor-spool', note: 'konteyner yalnız ekler' } },
    { id: 'anchors', label: 'anchors', type: 'volume', parent: 'tb-host', props: { path: '/Library/TabTab/anchors', note: 'root yazar, salt okunur' } },
  ]
  const es: E[] = [
    { s: 'browser', t: 'caddy', label: 'HTTPS 443', protocol: 'HTTPS', port: 443, encrypted: true },
    { s: 'phone', t: 'caddy', label: 'HTTPS 443', protocol: 'HTTPS', port: 443, encrypted: true },
    { s: 'caddy', t: 'server', label: 'HTTP 3000', protocol: 'HTTP', port: 3000, encrypted: false },
    { s: 'server', t: 'browser', label: 'SSE', protocol: 'SSE', encrypted: true },
    { s: 'claude', t: 'caddy', label: 'MCP /mcp', protocol: 'MCP', port: 443, encrypted: true },
    { s: 'runner', t: 'caddy', label: 'HTTPS 443', protocol: 'HTTPS', port: 443, encrypted: true },
    { s: 'runner', t: 'claude', label: 'oturum başlatır', protocol: 'process', encrypted: false },
    { s: 'server', t: 'sqlite', label: 'SQLite file', protocol: 'file', encrypted: false },
    { s: 'server', t: 'backups', label: 'şifreli yedek', protocol: 'file', encrypted: true },
    { s: 'server', t: 'spool', label: 'olay çapası', protocol: 'file', encrypted: false },
    { s: 'anchors', t: 'server', label: 'doğrulama (ro)', protocol: 'file', encrypted: false },
  ]
  return buildTopology(ns, es)
}

export function emptyTopology(): Body {
  return buildTopology([{ id: 'server', label: 'Sunucu', type: 'server' }], [])
}

export interface DiagramTemplateDef {
  id: string
  name: string
  description: string
  title: string
  body: () => Body
}

export const TOPOLOGY_TEMPLATES: readonly DiagramTemplateDef[] = [
  { id: 'tabtab-topolojisi', name: 'TabTab topolojisi', description: 'Caddy, sunucu, SQLite hacmi, Colima VM, ajan kullanıcısı ve Runner, MCP, telefon, çapa ve yedek dizinleri.', title: 'TabTab topolojisi', body: tabtabTopology },
  { id: 'bos-topoloji', name: 'Boş topoloji', description: 'Tek sunucu düğümüyle başlayan sistem haritası.', title: 'Yeni topoloji', body: emptyTopology },
]

/** Topoloji ve akış (C4, süreç) şablonları; sıra menü sırasıdır. */
export const DIAGRAM_TEMPLATES: readonly DiagramTemplateDef[] = [...TOPOLOGY_TEMPLATES, ...FLOW_TEMPLATES]

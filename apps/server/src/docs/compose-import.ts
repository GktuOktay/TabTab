import { parseDocument } from 'yaml'
import type { z } from 'zod'
import { DIAGRAM_LIMITS, TOPO_LIMITS, type DiagramBody, type TopoTypeT } from '@tabtab/api-contract'
import { validation } from '../core/errors.js'
import { layoutTopology, TOPO_NODE_W } from './topology-layout.js'

// docker compose YAML metni -> topoloji gövdesi. Dosya sistemi erişimi YOK: yalnız gönderilen metin işlenir; `include`, `extends`,
// `env_file` ve benzeri başvurular izlenmez. Güvenli ayrıştırma: boyut sınırı, takma ad (alias) sınırı (anchor bombası), özel etiket yok.

type Body = z.infer<typeof DiagramBody>
type Node = Body['nodes'][number]
type Edge = Body['edges'][number]
type Rec = Record<string, unknown>

const MAX_ALIAS = 20
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v)
const fail = (code: string): never => {
  throw validation({ path: 'yaml', code })
}

/** Görünmez/biçim karakterleri atar, uzunluğu kırpar (etiketler düz metindir). */
const clean = (s: unknown, max = 200): string =>
  String(s ?? '')
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '')
    .trim()
    .slice(0, max)

const idPart = (s: string): string => s.replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 40) || 'x'

function parseYaml(text: string): Rec {
  if (Buffer.byteLength(text, 'utf8') > TOPO_LIMITS.yaml * 2) fail('too_large')
  let js: unknown
  let bad = ''
  try {
    const doc = parseDocument(text, { schema: 'core', version: '1.2', uniqueKeys: true, strict: true, merge: true })
    if (doc.errors.length > 0 || doc.warnings.length > 0) bad = 'invalid_yaml'
    else js = doc.toJS({ maxAliasCount: MAX_ALIAS })
  } catch (e) {
    bad = /alias/i.test(e instanceof Error ? e.message : '') ? 'alias_limit' : 'invalid_yaml'
  }
  if (bad) return fail(bad)
  if (!isRec(js)) return fail('not_a_mapping')
  return js
}

interface Port {
  hostPort?: number
  target?: number
  proto: string
}
const num = (s: string | undefined): number | undefined => (s && /^\d{1,5}$/.test(s) && Number(s) <= 65535 ? Number(s) : undefined)

function parsePort(p: unknown): Port | null {
  if (typeof p === 'number') return { target: num(String(p)), proto: 'tcp' }
  if (isRec(p)) return { hostPort: num(String(p.published ?? '')), target: num(String(p.target ?? '')), proto: clean(p.protocol ?? 'tcp', 10).toLowerCase() || 'tcp' }
  if (typeof p !== 'string') return null
  const [main = '', proto = 'tcp'] = p.replace(/\$\{[^}]*\}/g, 'VAR').split('/')
  const parts = main.split(':')
  const target = num(parts[parts.length - 1]?.split('-')[0])
  const host = parts.length >= 2 ? num(parts[parts.length - 2]?.split('-')[0]) : undefined
  return { hostPort: host, target, proto: proto.toLowerCase().slice(0, 10) || 'tcp' }
}

const PROXY = /(caddy|nginx|traefik|haproxy|envoy|httpd|apache)/i
const DB = /(postgres|mysql|mariadb|mongo|redis|valkey|sqlite|clickhouse|cassandra|influx|cockroach|memcached|etcd)/i
const QUEUE = /(rabbitmq|kafka|nats|redpanda|activemq|mosquitto)/i

function typeOf(name: string, image: string): TopoTypeT {
  const s = `${image.split('@')[0]} ${name}`
  if (PROXY.test(s)) return 'reverse_proxy'
  if (DB.test(s)) return 'database'
  if (QUEUE.test(s)) return 'queue'
  return 'container'
}
const kindOf = (t: TopoTypeT): Node['kind'] => (t === 'database' || t === 'volume' ? 'veri' : t === 'external_service' || t === 'user' || t === 'device' ? 'dış' : 'süreç')

function protoLabel(port: number | undefined, proto: string): { protocol: string; encrypted: boolean } {
  if (proto === 'udp') return { protocol: 'UDP', encrypted: false }
  if (port === 443 || port === 8443) return { protocol: 'HTTPS', encrypted: true }
  if (port === 80 || port === 8080) return { protocol: 'HTTP', encrypted: false }
  return { protocol: 'TCP', encrypted: false }
}

const names = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : isRec(v) ? Object.keys(v) : [])

export function composeToTopology(text: string): Body {
  const root = parseYaml(text)
  const services = root.services
  if (!isRec(services) || Object.keys(services).length === 0) return fail('no_services')
  const svcNames = Object.keys(services)
  if (svcNames.length > TOPO_LIMITS.services) return fail('too_many_services')

  const nodes: Node[] = []
  const edges: Edge[] = []
  const used = new Set<string>()
  const uid = (base: string): string => {
    let id = base
    for (let i = 2; used.has(id); i++) id = `${base}-${i}`
    used.add(id)
    return id
  }
  type Props = NonNullable<NonNullable<Node['topo']>['props']>
  const add = (n: { id: string; label: string; type: TopoTypeT; parentId?: string; props?: Props }): string => {
    nodes.push({
      id: n.id,
      label: n.label,
      kind: kindOf(n.type),
      status: null,
      x: 0,
      y: 0,
      ...(n.type === 'network_zone' ? { shape: 'grup' as const } : {}),
      ...(n.parentId ? { parentId: n.parentId } : {}),
      topo: { type: n.type, ...(n.props && Object.keys(n.props).length ? { props: n.props } : {}) },
    })
    return n.id
  }
  const link = (source: string, target: string, label: string, topo: Edge['topo']): void => {
    edges.push({ id: `e${edges.length + 1}`, source, target, label: clean(label), ...(topo ? { topo } : {}) })
  }

  // Ağlar -> bölgeler
  const zoneOf = new Map<string, string>()
  const topNets = isRec(root.networks) ? root.networks : {}
  for (const [name, def] of Object.entries(topNets).slice(0, 50)) {
    const subnet = isRec(def) && isRec(def.ipam) && Array.isArray(def.ipam.config) && isRec(def.ipam.config[0]) ? clean(def.ipam.config[0].subnet, 60) : ''
    const id = uid(`net-${idPart(name)}`)
    zoneOf.set(name, id)
    add({ id, label: clean(name), type: 'network_zone', ...(subnet ? { props: { note: subnet } } : {}) })
  }

  // Servisler -> kapsayıcı düğümleri
  const svcId = new Map<string, string>()
  const portsOf = new Map<string, Port[]>()
  const exposeOf = new Map<string, number[]>()
  let proxy: string | null = null
  for (const name of svcNames) {
    const def = isRec(services[name]) ? (services[name] as Rec) : {}
    const image = clean(def.image, 200)
    const type = typeOf(name, image)
    const nets = names(def.networks)
    const firstNet = nets.find((n) => zoneOf.has(n))
    const netDef = isRec(def.networks) && firstNet && isRec(def.networks[firstNet]) ? (def.networks[firstNet] as Rec) : null
    const ip = clean(netDef?.ipv4_address, 60)
    const ports = (Array.isArray(def.ports) ? def.ports : []).map(parsePort).filter((p): p is Port => p !== null)
    const expose = (Array.isArray(def.expose) ? def.expose : []).map((p) => num(String(p))).filter((p): p is number => p !== undefined)
    portsOf.set(name, ports)
    exposeOf.set(name, expose)
    const targets = [...new Set([...ports.map((p) => p.target), ...expose].filter((p): p is number => p !== undefined))]
    const props: Props = {
      ...(image ? { image } : {}),
      ...(ip ? { host: ip } : {}),
      ...(targets.length ? { port: targets.join(', ').slice(0, 200) } : {}),
      ...(nets.length > 1 ? { note: `ağlar: ${nets.join(', ')}`.slice(0, 200) } : {}),
    }
    const id = uid(`svc-${idPart(name)}`)
    svcId.set(name, id)
    if (type === 'reverse_proxy' && proxy === null) proxy = id
    add({ id, label: clean(name), type, props, ...(firstNet ? { parentId: zoneOf.get(firstNet)! } : {}) })
  }

  // Yayınlanan portlar -> ana makineden servise kenar
  const published = [...portsOf.values()].some((ps) => ps.some((p) => p.hostPort !== undefined))
  let host: string | null = null
  if (published) host = add({ id: uid('host'), label: 'Ana makine', type: 'server' })
  for (const name of svcNames) {
    const sid = svcId.get(name)!
    for (const p of portsOf.get(name)!) {
      if (p.hostPort === undefined || !host) continue
      const { protocol, encrypted } = protoLabel(p.hostPort, p.proto)
      link(host, sid, `${protocol} ${p.hostPort}`, { protocol, port: p.hostPort, direction: 'forward', encrypted })
    }
  }
  // Yayınlanmayan ama `expose` eden servisler: ters vekil varsa vekilden bağlanır
  if (proxy) {
    for (const name of svcNames) {
      const sid = svcId.get(name)!
      if (sid === proxy || portsOf.get(name)!.some((p) => p.hostPort !== undefined)) continue
      const port = exposeOf.get(name)![0]
      if (port === undefined) continue
      link(proxy, sid, `HTTP ${port}`, { protocol: 'HTTP', port, direction: 'forward', encrypted: false })
    }
  }
  // depends_on (aynı çifte kenar yoksa)
  for (const name of svcNames) {
    const def = isRec(services[name]) ? (services[name] as Rec) : {}
    for (const dep of names(def.depends_on)) {
      const a = svcId.get(name)
      const b = svcId.get(dep)
      if (!a || !b || edges.some((e) => (e.source === a && e.target === b) || (e.source === b && e.target === a))) continue
      link(a, b, 'depends_on', { protocol: 'depends_on', direction: 'forward' })
    }
  }

  // Hacimler -> hacim düğümleri (adlandırılmış ve bind)
  const vols = new Map<string, string>()
  const volume = (key: string, label: string, props: Record<string, string>): string => {
    const hit = vols.get(key)
    if (hit) return hit
    const id = uid(`vol-${idPart(key)}`)
    vols.set(key, id)
    add({ id, label: clean(label), type: 'volume', props })
    return id
  }
  const topVols = isRec(root.volumes) ? Object.keys(root.volumes).slice(0, 50) : []
  for (const name of svcNames) {
    const def = isRec(services[name]) ? (services[name] as Rec) : {}
    for (const v of (Array.isArray(def.volumes) ? def.volumes : []).slice(0, 50)) {
      let src: string
      let dst: string
      let mode: string
      let kind = ''
      if (typeof v === 'string') {
        const [a = '', b = '', c = ''] = v.replace(/\$\{[^}]*\}/g, 'VAR').split(':')
        if (b === '') continue // adsız hacim
        src = a
        dst = b
        mode = c
      } else if (isRec(v)) {
        kind = clean(v.type, 20)
        if (kind === 'tmpfs') continue
        src = clean(v.source, 200)
        dst = clean(v.target, 200)
        mode = v.read_only === true ? 'ro' : ''
        if (!src) continue
      } else continue
      const isBind = kind === 'bind' || src.startsWith('/') || src.startsWith('.') || src.startsWith('~')
      const vid = isBind ? volume(`bind:${src}`, src, { path: clean(src), note: 'bind mount' }) : volume(`named:${src}`, src, { note: 'adlandırılmış hacim' })
      link(svcId.get(name)!, vid, `${clean(dst, 120)}${mode === 'ro' ? ' (ro)' : ''}`, { protocol: 'mount', direction: 'forward' })
    }
  }
  for (const name of topVols) volume(`named:${name}`, name, { note: 'adlandırılmış hacim' })

  if (nodes.length > DIAGRAM_LIMITS.nodes || edges.length > DIAGRAM_LIMITS.edges) return fail('too_large_graph')

  // Yerleşim
  const placed = layoutTopology(
    nodes.map((n) => ({ id: n.id, ...(n.parentId ? { parentId: n.parentId } : {}), ...(n.shape === 'grup' ? { zone: true } : {}) })),
    edges,
  )
  for (const n of nodes) {
    const p = placed.get(n.id)
    if (!p) continue
    n.x = p.x
    n.y = p.y
    if (n.shape === 'grup') {
      n.w = Math.min(5000, p.w)
      n.h = Math.min(5000, p.h)
    } else if (p.w !== TOPO_NODE_W) n.w = p.w
  }
  // Ebeveyn (bölge) çocuklardan önce
  nodes.sort((a, b) => Number(b.shape === 'grup') - Number(a.shape === 'grup'))
  return { kind: 'topology', nodes, edges, steps: [] }
}

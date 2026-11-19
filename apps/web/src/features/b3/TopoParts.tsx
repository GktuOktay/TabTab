import { Handle, MarkerType, Position, type EdgeMarker, type NodeProps, type NodeTypes } from '@xyflow/react'
import { Bot, Cloud, Container, Cpu, Database, HardDrive, Laptop, ListOrdered, Network, Server, Shield, Smartphone, User, Waypoints, type LucideIcon } from 'lucide-react'
import type { DiagramEdge, DiagramNode, TopoEdgeInfo, TopoNodeInfo, TopoType } from '@tabtab/domain'
import { Button } from '../../ui'
import { descendants, isZoneType, PROP_FIELDS, setParent, setTopoProp, setTopoType, TOPO_LABEL, TOPO_NODE_TYPES, TOPO_ZONE_TYPES, patchEdgeTopo, type PropKey } from './topoModel'
import type { Draft } from './canvasModel'

// Topoloji tuval parçaları: düğüm/bölge çizimi (lucide simgeleri), palet, özellik denetçisi ve gösterge. Metinler düz metindir.

const ICON: Record<TopoType, LucideIcon> = {
  server: Server,
  vm: Cpu,
  container: Container,
  database: Database,
  volume: HardDrive,
  reverse_proxy: Waypoints,
  external_service: Cloud,
  user: User,
  device: Smartphone,
  agent: Bot,
  queue: ListOrdered,
  network: Network,
  network_zone: Network,
  trust_boundary: Shield,
  environment: Cloud,
}
function TopoIcon({ topo, size }: { topo: TopoNodeInfo; size: number }) {
  const Icon = topo.type === 'device' && topo.props?.variant === 'laptop' ? Laptop : ICON[topo.type]
  return <Icon size={size} strokeWidth={1.75} aria-hidden="true" className="tn-icon" />
}

/** Düğüm altı kısa özet: adres, port, imaj ya da yol. */
const sub = (t: TopoNodeInfo): string => [t.props?.host, t.props?.port && `:${t.props.port}`, !t.props?.host && !t.props?.port ? (t.props?.image ?? t.props?.path ?? '') : ''].filter(Boolean).join('')

interface TopoData extends Record<string, unknown> {
  label: unknown
  topo: TopoNodeInfo
}

function TopoNodeView({ data }: NodeProps) {
  const d = data as TopoData
  const s = sub(d.topo)
  return (
    <>
      <Handle type="target" position={Position.Left} />
      <TopoIcon topo={d.topo} size={18} />
      <span className="tn-text">
        <span className="tn-label">{d.label as never}</span>
        {s && <small className="tn-sub">{s}</small>}
      </span>
      <Handle type="source" position={Position.Right} />
    </>
  )
}

function TopoZoneView({ data }: NodeProps) {
  const d = data as TopoData
  return (
    <div className="tz-head">
      <TopoIcon topo={d.topo} size={14} />
      <span className="tz-label">{d.label as never}</span>
      <small className="tz-kind">{TOPO_LABEL[d.topo.type]}</small>
    </div>
  )
}

export const TOPO_NODE_VIEWS: NodeTypes = { topo: TopoNodeView, topoZone: TopoZoneView }

/** Kenar çizgisi: şifreli düz, şifresiz kesik; yön oklarla. */
export function edgeVisual(t?: TopoEdgeInfo): { style?: { strokeDasharray: string }; className: string; markerEnd?: EdgeMarker; markerStart?: EdgeMarker } {
  const arrow: EdgeMarker = { type: MarkerType.ArrowClosed }
  const dir = t?.direction ?? 'forward'
  return {
    className: t?.encrypted === true ? 'te-enc' : t?.encrypted === false ? 'te-plain' : '',
    ...(t?.encrypted === false ? { style: { strokeDasharray: '6 4' } } : {}),
    ...(dir !== 'none' ? { markerEnd: arrow } : {}),
    ...(dir === 'both' ? { markerStart: arrow } : {}),
  }
}

/* ---------- palet ---------- */

export function TopoPalette({ disabled, onAdd }: { disabled: boolean; onAdd: (t: TopoType) => void }) {
  return (
    <div className="b3-row tp-palette" role="group" aria-label="Topoloji paleti">
      {TOPO_NODE_TYPES.map((t) => {
        const Icon = ICON[t]
        return (
          <Button key={t} size="sm" disabled={disabled} onClick={() => onAdd(t)} aria-label={`${TOPO_LABEL[t]} ekle`} title={`${TOPO_LABEL[t]} ekle`}>
            <Icon size={14} strokeWidth={1.75} aria-hidden="true" />
            <span className="dv-lbl">{TOPO_LABEL[t]}</span>
          </Button>
        )
      })}
      {TOPO_ZONE_TYPES.map((t) => {
        const Icon = ICON[t]
        return (
          <Button key={t} size="sm" disabled={disabled} onClick={() => onAdd(t)} aria-label={`${TOPO_LABEL[t]} ekle`} title={`${TOPO_LABEL[t]} ekle (bölge)`}>
            <Icon size={14} strokeWidth={1.75} aria-hidden="true" />
            <span className="dv-lbl">{TOPO_LABEL[t]}</span>
          </Button>
        )
      })}
    </div>
  )
}

/* ---------- gösterge ---------- */

export function TopoLegend() {
  return (
    <section aria-label="Gösterge" className="tp-legend">
      <h3>Gösterge</h3>
      <ul className="b3-list tp-legend-list">
        {[...TOPO_NODE_TYPES, ...TOPO_ZONE_TYPES].map((t) => {
          const Icon = ICON[t]
          return (
            <li key={t}>
              <Icon size={14} strokeWidth={1.75} aria-hidden="true" /> {TOPO_LABEL[t]}
              {isZoneType(t) ? ' (bölge)' : ''}
            </li>
          )
        })}
        <li>
          <svg width="34" height="8" aria-hidden="true">
            <line x1="1" y1="4" x2="33" y2="4" stroke="currentColor" strokeWidth="2" />
          </svg>{' '}
          Şifreli bağlantı (düz çizgi)
        </li>
        <li>
          <svg width="34" height="8" aria-hidden="true">
            <line x1="1" y1="4" x2="33" y2="4" stroke="currentColor" strokeWidth="2" strokeDasharray="6 4" />
          </svg>{' '}
          Şifresiz bağlantı (kesik çizgi)
        </li>
        <li>Ok yönü: veri/istek akışı; çift ok iki yönlü</li>
      </ul>
    </section>
  )
}

/* ---------- denetçi (özellikler) ---------- */

interface NodeInspectorProps {
  draft: Draft
  node: DiagramNode
  setDraft: (d: Draft) => void
}

export function TopoNodeInspector({ draft, node, setDraft }: NodeInspectorProps) {
  const topo = node.topo!
  const zone = isZoneType(topo.type)
  const blocked = descendants(draft.nodes, node.id)
  const zones = draft.nodes.filter((n) => n.shape === 'grup' && n.id !== node.id && !blocked.has(n.id))
  const types = zone ? TOPO_ZONE_TYPES : TOPO_NODE_TYPES
  const fields = zone ? PROP_FIELDS.filter(([k]) => k === 'env' || k === 'note') : PROP_FIELDS
  return (
    <section aria-label="Topoloji özellikleri">
      <h3>Özellikler</h3>
      <div className="b3-row">
        <label>
          Tür{' '}
          <select aria-label="Topoloji türü" value={topo.type} onChange={(e) => setDraft(setTopoType(draft, node.id, e.target.value as TopoType))}>
            {types.map((t) => (
              <option key={t} value={t}>{TOPO_LABEL[t]}</option>
            ))}
          </select>
        </label>
        <label>
          Bölge{' '}
          <select aria-label="Bölge (içinde)" value={node.parentId ?? ''} onChange={(e) => setDraft(setParent(draft, node.id, e.target.value || null))}>
            <option value="">Yok</option>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>{z.label}</option>
            ))}
          </select>
        </label>
        {topo.type === 'device' && (
          <label>
            Cihaz{' '}
            <select aria-label="Cihaz türü" value={topo.props?.variant ?? 'phone'} onChange={(e) => setDraft(setTopoProp(draft, node.id, 'variant', e.target.value))}>
              <option value="phone">Telefon</option>
              <option value="laptop">Dizüstü</option>
            </select>
          </label>
        )}
      </div>
      <div className="b3-row">
        {fields.map(([k, label]) => (
          <label key={k}>
            {label}{' '}
            <input aria-label={`Özellik: ${label}`} value={topo.props?.[k as PropKey] ?? ''} maxLength={200} onChange={(e) => setDraft(setTopoProp(draft, node.id, k as PropKey, e.target.value))} />
          </label>
        ))}
      </div>
    </section>
  )
}

export function TopoEdgeInspector({ draft, edge, setDraft }: { draft: Draft; edge: DiagramEdge; setDraft: (d: Draft) => void }) {
  const t = edge.topo ?? {}
  return (
    <section aria-label="Bağlantı özellikleri">
      <h3>Bağlantı</h3>
      <div className="b3-row">
        <label>
          Protokol{' '}
          <input aria-label="Protokol" value={t.protocol ?? ''} maxLength={40} onChange={(e) => setDraft(patchEdgeTopo(draft, edge.id, { protocol: e.target.value }))} />
        </label>
        <label>
          Port{' '}
          <input
            aria-label="Port"
            inputMode="numeric"
            value={t.port ?? ''}
            maxLength={5}
            onChange={(e) => {
              const v = e.target.value.replace(/\D/g, '')
              setDraft(patchEdgeTopo(draft, edge.id, { port: v === '' ? undefined : Math.min(65535, Number(v)) }))
            }}
          />
        </label>
        <label>
          Yön{' '}
          <select aria-label="Yön" value={t.direction ?? 'forward'} onChange={(e) => setDraft(patchEdgeTopo(draft, edge.id, { direction: e.target.value as NonNullable<TopoEdgeInfo['direction']> }))}>
            <option value="forward">Tek yön</option>
            <option value="both">İki yön</option>
            <option value="none">Yönsüz</option>
          </select>
        </label>
        <label>
          <input type="checkbox" aria-label="Şifreli" checked={t.encrypted === true} onChange={(e) => setDraft(patchEdgeTopo(draft, edge.id, { encrypted: e.target.checked }))} /> Şifreli
        </label>
      </div>
    </section>
  )
}

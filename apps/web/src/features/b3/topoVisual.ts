import { MarkerType, type EdgeMarker, type NodeTypes } from '@xyflow/react'
import type { TopoEdgeInfo } from '@tabtab/domain'
import { TopoNodeView, TopoZoneView } from './TopoParts'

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

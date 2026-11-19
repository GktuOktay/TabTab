import type { DiagramEdge, DiagramNode } from '@tabtab/domain'
import { imageToPngBlob, loadImage, saveHref, savePng, saveText } from '../../ui/exportImage'
import { NODE_H, NODE_W, type Draft } from './canvasModel'
import { sanitizeSvgString, svgDataUrl } from './svgSanitize'

// WP-19 (F-58): tuvalın o anki hâlini (kaydedilmemiş değişiklikler dahil) SVG, PNG ve JSON olarak dışa aktarır.
// SVG, düğüm/kenar yapısından üretilir (xyflow DOM'u kopyalanmaz); çıktı yine svg süzgecinden geçer, etiketler kaçışlıdır.

const PAD = 24
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const FILL: Record<DiagramNode['kind'], string> = { süreç: '#e9f2ff', karar: '#fff7d6', veri: '#dcfff1', dış: '#f1f2f4' }
const sizeOf = (n: DiagramNode): { w: number; h: number } => ({ w: n.w ?? (n.shape === 'grup' ? 320 : NODE_W), h: n.h ?? (n.shape === 'grup' ? 180 : NODE_H) })

/** Uzun etiketi kısaltır (tek satır). */
const fit = (s: string, w: number): string => {
  const max = Math.max(4, Math.floor((w - 12) / 7))
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}

export function diagramToSvg(d: Pick<Draft, 'nodes' | 'edges'>, title = 'Diyagram'): string {
  const nodes = d.nodes
  const xs = nodes.flatMap((n) => [n.x, n.x + sizeOf(n).w])
  const ys = nodes.flatMap((n) => [n.y, n.y + sizeOf(n).h])
  const minX = xs.length ? Math.min(...xs) - PAD : 0
  const minY = ys.length ? Math.min(...ys) - PAD : 0
  const W = xs.length ? Math.max(...xs) + PAD - minX : 200
  const H = ys.length ? Math.max(...ys) + PAD - minY : 100
  const at = new Map(nodes.map((n) => [n.id, { cx: n.x + sizeOf(n).w / 2 - minX, cy: n.y + sizeOf(n).h / 2 - minY }]))
  const parts: string[] = []
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(W)}" height="${Math.round(H)}" viewBox="0 0 ${Math.round(W)} ${Math.round(H)}" font-family="sans-serif" font-size="12">`)
  parts.push(`<title>${esc(title)}</title>`)
  parts.push('<defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="#44546f"/></marker></defs>')
  parts.push(`<rect x="0" y="0" width="${Math.round(W)}" height="${Math.round(H)}" fill="#ffffff"/>`)
  for (const n of nodes.filter((x) => x.shape === 'grup')) {
    const { w, h } = sizeOf(n)
    parts.push(`<rect x="${Math.round(n.x - minX)}" y="${Math.round(n.y - minY)}" width="${w}" height="${h}" rx="8" fill="#f7f8f9" stroke="#8590a2" stroke-dasharray="6 4"/>`)
    parts.push(`<text x="${Math.round(n.x - minX + 10)}" y="${Math.round(n.y - minY + 16)}" fill="#44546f" font-weight="bold">${esc(fit(n.label, w))}</text>`)
  }
  for (const e of d.edges as DiagramEdge[]) {
    const a = at.get(e.source)
    const b = at.get(e.target)
    if (!a || !b) continue
    parts.push(`<line x1="${Math.round(a.cx)}" y1="${Math.round(a.cy)}" x2="${Math.round(b.cx)}" y2="${Math.round(b.cy)}" stroke="#44546f" stroke-width="1.5" marker-end="url(#arr)"/>`)
  }
  for (const n of nodes.filter((x) => x.shape !== 'grup')) {
    const { w, h } = sizeOf(n)
    const x = Math.round(n.x - minX)
    const y = Math.round(n.y - minY)
    const fill = n.shape === 'not' ? '#fff3b0' : FILL[n.kind]
    parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${n.kind === 'karar' ? 18 : 6}" fill="${fill}" stroke="#44546f"${n.kind === 'dış' ? ' stroke-dasharray="4 3"' : ''}/>`)
    parts.push(`<text x="${x + w / 2}" y="${y + h / 2 + 4}" text-anchor="middle" fill="#172b4d">${esc(fit(n.label, w))}</text>`)
  }
  for (const e of d.edges as DiagramEdge[]) {
    const a = at.get(e.source)
    const b = at.get(e.target)
    if (!a || !b || !e.label) continue
    const mx = Math.round((a.cx + b.cx) / 2)
    const my = Math.round((a.cy + b.cy) / 2)
    const text = esc(e.label.length > 40 ? `${e.label.slice(0, 39)}…` : e.label)
    parts.push(`<text x="${mx}" y="${my - 4}" text-anchor="middle" fill="#172b4d" stroke="#ffffff" stroke-width="3" paint-order="stroke">${text}</text>`)
  }
  parts.push('</svg>')
  return sanitizeSvgString(parts.join(''))
}

/** Yeniden içe aktarılabilir gövde (DiagramBody biçimi). */
export function diagramToJson(d: Draft, kind?: 'topology'): string {
  return JSON.stringify({ ...(kind ? { kind } : {}), nodes: d.nodes, edges: d.edges, steps: d.steps }, null, 2)
}

export const exportName = (title: string): string =>
  title
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .toLowerCase()
    .slice(0, 60) || 'diyagram'

export type ExportFormat = 'svg' | 'png' | 'json'

/** Seçilen biçimde indirir; PNG için SVG önce görüntü olarak yüklenir. Hatada Error (Türkçe ileti). */
export async function exportDiagram(format: ExportFormat, d: Draft, title: string, kind?: 'topology'): Promise<void> {
  const name = exportName(title)
  if (format === 'json') return saveText(diagramToJson(d, kind), 'application/json', name, 'json')
  const url = svgDataUrl(diagramToSvg(d, title))
  if (format === 'svg') return saveHref(url, name, 'svg')
  const blob = await imageToPngBlob(await loadImage(url).catch(() => Promise.reject(new Error('PNG üretilemedi.'))))
  if (!blob) throw new Error('PNG üretilemedi.')
  savePng(blob, name)
}

/**
 * Basit Mermaid "flowchart" ayrıştırıcısı (prototip): düğüm tanımları ve oklar.
 * Desteklenen: `flowchart|graph LR|RL|TD|TB|BT`, `id[etiket]`, `id{etiket}`, `id([etiket])`, `id[(etiket)]`, `id(etiket)`,
 * `A --> B`, `A -- metin --> B`, `A -->|metin| B`, zincir (`A --> B --> C`), `;` ile ayrılmış deyimler, `%%` yorumları.
 * Gerisi (subgraph, stil, kesikli/kalın ok, başka diyagram türü…) anlaşılır bir hatayla reddedilir; sessizce yutulmaz.
 */
import type { DiagramEdge, DiagramNode, DiagramNodeKind } from '@tabtab/domain'

export type Direction = 'LR' | 'RL' | 'TD' | 'BT'
export type MermaidResult = { ok: true; nodes: DiagramNode[]; edges: DiagramEdge[]; direction: Direction } | { ok: false; error: string; line: number }

/** Önceki graf: aynı id'li düğümün konumu, durumu ve bağlı işi korunur. */
export interface PrevGraph {
  nodes: DiagramNode[]
}

const ID = /[A-Za-z_][A-Za-z0-9_]*/y
const SHAPES: Array<{ open: string; close: string; kind: DiagramNodeKind }> = [
  { open: '[(', close: ')]', kind: 'veri' },
  { open: '([', close: '])', kind: 'dış' },
  { open: '[', close: ']', kind: 'süreç' },
  { open: '{', close: '}', kind: 'karar' },
  { open: '(', close: ')', kind: 'süreç' },
]
const UNSUPPORTED_WORDS = /^(subgraph|end|classDef|class|style|linkStyle|click|direction|sequenceDiagram|classDiagram|stateDiagram|erDiagram|gantt|pie|journey|gitGraph|mindmap|timeline)\b/

class Fail extends Error {}

const cleanLabel = (raw: string) => raw.trim().replace(/^"(.*)"$/s, '$1').trim()

function readNode(line: string, at: number): { id: string; label: string | null; kind: DiagramNodeKind | null; end: number } {
  ID.lastIndex = at
  const m = ID.exec(line)
  if (!m) throw new Fail(`Düğüm adı bekleniyordu: "${line.slice(at, at + 12).trim() || line.trim()}"`)
  const id = m[0]
  const pos = at + id.length
  for (const sh of SHAPES) {
    if (!line.startsWith(sh.open, pos)) continue
    const from = pos + sh.open.length
    const to = line.indexOf(sh.close, from)
    if (to < 0) throw new Fail(`"${id}" düğümünün etiketi kapanmamış (${sh.close} bekleniyordu)`)
    const label = cleanLabel(line.slice(from, to))
    if (!label) throw new Fail(`"${id}" düğümünün etiketi boş`)
    return { id, label, kind: sh.kind, end: to + sh.close.length }
  }
  return { id, label: null, kind: null, end: pos }
}

const skip = (line: string, at: number) => {
  let i = at
  while (i < line.length && /\s/.test(line[i])) i++
  return i
}

/** `pos`ta bir ok varsa okur: { label, end }. Yoksa null. Desteklenmeyen ok biçimi hata verir. */
function readArrow(line: string, at: number): { label?: string; end: number } | null {
  const rest = line.slice(at)
  let m = /^-->\|([^|]*)\|/.exec(rest)
  if (m) return { label: m[1].trim() || undefined, end: at + m[0].length }
  m = /^-->/.exec(rest)
  if (m) return { end: at + 3 }
  m = /^--\s+(.+?)\s+-->/.exec(rest)
  if (m) return { label: cleanLabel(m[1]) || undefined, end: at + m[0].length }
  if (/^(-\.|==|--[ox>]|---|~~~|<--|<-)/.test(rest)) throw new Fail(`Desteklenmeyen ok biçimi: "${rest.slice(0, 8).trim()}…" (yalnız -->, -- metin -->, -->|metin| desteklenir)`)
  return null
}

/** Katmanlı konumlandırma: kaynaktan derinliğe göre sütun, aynı sütunda sıraya göre satır. */
function layout(nodes: DiagramNode[], edges: DiagramEdge[], dir: Direction, fixed: Set<string>) {
  const depth = new Map<string, number>()
  const incoming = new Map<string, string[]>()
  for (const e of edges) incoming.set(e.target, [...(incoming.get(e.target) ?? []), e.source])
  const visit = (id: string, stack: Set<string>): number => {
    if (depth.has(id)) return depth.get(id)!
    if (stack.has(id)) return 0
    stack.add(id)
    const d = Math.max(-1, ...(incoming.get(id) ?? []).map((s) => visit(s, stack))) + 1
    stack.delete(id)
    depth.set(id, d)
    return d
  }
  for (const n of nodes) visit(n.id, new Set())
  const rowOf = new Map<number, number>()
  const flip = dir === 'RL' || dir === 'BT'
  const maxD = Math.max(0, ...depth.values())
  for (const n of nodes) {
    const d = depth.get(n.id) ?? 0
    const row = rowOf.get(d) ?? 0
    rowOf.set(d, row + 1)
    if (fixed.has(n.id)) continue
    const along = (flip ? maxD - d : d) * 240
    const across = row * 130
    if (dir === 'LR' || dir === 'RL') {
      n.x = along
      n.y = across
    } else {
      n.x = across * 1.6
      n.y = along * 0.6
    }
  }
}

export function parseMermaid(text: string, prev?: PrevGraph): MermaidResult {
  const lines = text.split(/\r?\n/)
  let header = -1
  let direction: Direction = 'LR'
  const nodes = new Map<string, DiagramNode>()
  const edges: DiagramEdge[] = []
  let lineNo = 0
  try {
    for (let i = 0; i < lines.length; i++) {
      lineNo = i + 1
      const raw = lines[i].replace(/%%.*$/, '').trim()
      if (!raw) continue
      if (header < 0) {
        const h = /^(flowchart|graph)(?:\s+(LR|RL|TD|TB|BT))?\s*;?$/.exec(raw)
        if (!h) {
          if (/^[A-Za-z]+Diagram\b|^(gantt|pie|journey|gitGraph|mindmap|timeline)\b/.test(raw)) throw new Fail(`Yalnız "flowchart" desteklenir; "${raw.split(/\s/)[0]}" diyagramı çizilemez`)
          throw new Fail('İlk satır "flowchart LR" ya da "flowchart TD" gibi olmalı')
        }
        header = i
        direction = h[2] === 'TB' ? 'TD' : ((h[2] as Direction | undefined) ?? 'TD')
        continue
      }
      for (const stmt of raw.split(';')) {
        const s = stmt.trim()
        if (!s) continue
        if (UNSUPPORTED_WORDS.test(s)) throw new Fail(`Desteklenmeyen sözdizimi: "${s.split(/\s/)[0]}"`)
        let at = 0
        let from: string | null = null
        let pending: { label?: string } | null = null
        while (at < s.length) {
          const n = readNode(s, at)
          const cur = nodes.get(n.id)
          if (!cur) nodes.set(n.id, { id: n.id, label: n.label ?? n.id, kind: n.kind ?? 'süreç', status: null, x: 0, y: 0 })
          else if (n.label !== null) {
            cur.label = n.label
            cur.kind = n.kind ?? cur.kind
          }
          if (from !== null && pending) {
            let id = `${from}-${n.id}`
            for (let k = 2; edges.some((e) => e.id === id); k++) id = `${from}-${n.id}-${k}`
            edges.push({ id, source: from, target: n.id, ...(pending.label ? { label: pending.label } : {}) })
          }
          at = skip(s, n.end)
          if (at >= s.length) break
          const arrow = readArrow(s, at)
          if (!arrow) throw new Fail(`Beklenmeyen sözdizimi: "${s.slice(at, at + 14).trim()}"`)
          from = n.id
          pending = { label: arrow.label }
          at = skip(s, arrow.end)
          if (at >= s.length) throw new Fail('Okun sonunda hedef düğüm eksik')
        }
      }
    }
  } catch (e) {
    if (e instanceof Fail) return { ok: false, error: `Satır ${lineNo}: ${e.message}`, line: lineNo }
    throw e
  }
  if (header < 0) return { ok: false, error: 'Boş kod: "flowchart LR" ile başlayıp düğüm ve oklar yazın', line: 1 }
  if (nodes.size === 0) return { ok: false, error: 'Diyagramda hiç düğüm yok', line: header + 1 }
  const list = [...nodes.values()]
  const fixed = new Set<string>()
  for (const n of list) {
    const old = prev?.nodes.find((x) => x.id === n.id)
    if (!old) continue
    n.x = old.x
    n.y = old.y
    n.status = old.status
    if (old.issueKey) n.issueKey = old.issueKey
    fixed.add(n.id)
  }
  layout(list, edges, direction, fixed)
  return { ok: true, nodes: list, edges, direction }
}

const SHAPE_OF: Record<DiagramNodeKind, [string, string]> = { süreç: ['[', ']'], karar: ['{', '}'], veri: ['[(', ')]'], dış: ['([', '])'] }
const safeId = (id: string) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(id) ? id : `n_${id.replace(/[^A-Za-z0-9_]/g, '_')}`)

/** Graftan Mermaid metni üretir (öneri kabulünden sonra kod sekmesi güncel kalsın). */
export function toMermaid(nodes: DiagramNode[], edges: DiagramEdge[], direction: Direction = 'LR'): string {
  const lines = [`flowchart ${direction}`]
  const used = new Set<string>()
  const ref = (id: string) => {
    const n = nodes.find((x) => x.id === id)
    if (!n) return safeId(id)
    if (used.has(id)) return safeId(id)
    used.add(id)
    const [a, b] = SHAPE_OF[n.kind]
    return `${safeId(id)}${a}${n.label}${b}`
  }
  for (const e of edges) lines.push(`  ${ref(e.source)} ${e.label ? `-- ${e.label} -->` : '-->'} ${ref(e.target)}`)
  for (const n of nodes) if (!used.has(n.id)) lines.push(`  ${ref(n.id)}`)
  return lines.join('\n')
}

export const directionOf = (mermaid: string | undefined): Direction => {
  const m = /^\s*(?:flowchart|graph)\s+(LR|RL|TD|TB|BT)/m.exec(mermaid ?? '')
  return m ? (m[1] === 'TB' ? 'TD' : (m[1] as Direction)) : 'LR'
}

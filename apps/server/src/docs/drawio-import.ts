import { inflateRawSync } from 'node:zlib'
import type { z } from 'zod'
import { DIAGRAM_LIMITS, DRAWIO_LIMITS, type DiagramBody } from '@tabtab/api-contract'
import { validation } from '../core/errors.js'

// WP-19 (F-59): draw.io (.drawio / mxfile) -> akış diyagramı gövdesi. Yalnız gönderilen metin işlenir.
// Güvenli ayrıştırma: DTD/DOCTYPE/ENTITY ve işlem yönergesi (xml bildirimi hariç) REDDEDİLİR; yalnız beş hazır varlık ve sayısal
// karakter başvurusu çözülür (başka `&ad;` başvurusu reddedilir, dış kaynak yok); boyut, derinlik ve öğe sayısı sınırlıdır.
// Sıkıştırılmış gövde (`<diagram>` içinde base64 + ham deflate + URL kodlaması) açılırken çıktı boyutu sınırlanır (zip bombası).

type Body = z.infer<typeof DiagramBody>
type Node = Body['nodes'][number]
type Edge = Body['edges'][number]

interface El {
  name: string
  attrs: Record<string, string>
  kids: El[]
  text: string
}

const MAX_DEPTH = 40
const MAX_ELEMENTS = 20_000
const fail = (code: string): never => {
  throw validation({ path: 'xml', code })
}

const NAMED: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }
function decode(s: string, lenient = false): string {
  return s.replace(/&(#x[0-9A-Fa-f]{1,6}|#\d{1,7}|[A-Za-z][A-Za-z0-9]{0,15});/g, (m, ref: string) => {
    if (ref[0] === '#') {
      const cp = ref[1] === 'x' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10)
      return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : ''
    }
    const v = NAMED[ref]
    if (v !== undefined) return v
    return lenient ? (ref === 'nbsp' ? ' ' : m) : fail('entity_not_allowed')
  })
}

/** Küçük, katı XML ayrıştırıcı (yalnız öğe/öznitelik/metin). */
function parseXml(src: string): El {
  if (/<!DOCTYPE|<!ENTITY|<!ELEMENT|<!ATTLIST/i.test(src)) fail('dtd_not_allowed')
  const text = src.replace(/^\uFEFF/, '')
  const root: El = { name: '#root', attrs: {}, kids: [], text: '' }
  const stack: El[] = [root]
  const tag = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?([\s\S]*?)\?>|<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/g
  let last = 0
  let count = 0
  let m: RegExpExecArray | null
  const addText = (t: string, raw: boolean): void => {
    if (!t) return
    const top = stack[stack.length - 1]!
    if (top.text.length < DRAWIO_LIMITS.inflated) top.text += raw ? t : decode(t)
  }
  while ((m = tag.exec(text))) {
    const between = text.slice(last, m.index)
    if (between.includes('<')) fail('invalid_xml')
    addText(between, false)
    last = tag.lastIndex
    if (m[0].startsWith('<!--')) continue
    if (m[1] !== undefined) {
      addText(m[1], true)
      continue
    }
    if (m[2] !== undefined) {
      if (!/^xml\s/i.test(m[2]) || m.index !== 0) fail('processing_instruction_not_allowed')
      continue
    }
    const closing = m[3] === '/'
    const name = m[4]!
    if (closing) {
      if (stack.length < 2 || stack[stack.length - 1]!.name !== name) fail('invalid_xml')
      stack.pop()
      continue
    }
    if (++count > MAX_ELEMENTS) fail('too_large')
    const attrs: Record<string, string> = {}
    for (const a of (m[5] ?? '').matchAll(/([\w.:-]+)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/g)) {
      if (a[1]! in attrs) fail('invalid_xml')
      attrs[a[1]!] = decode(a[2] ?? a[3] ?? '')
    }
    const el: El = { name, attrs, kids: [], text: '' }
    stack[stack.length - 1]!.kids.push(el)
    if (m[6] !== '/') {
      if (stack.length > MAX_DEPTH) fail('too_deep')
      stack.push(el)
    }
  }
  if (text.slice(last).includes('<')) fail('invalid_xml')
  addText(text.slice(last), false)
  if (stack.length !== 1 || root.kids.length !== 1) fail('invalid_xml')
  return root.kids[0]!
}

const find = (e: El, name: string): El | undefined => e.kids.find((k) => k.name === name)

/** `<diagram>` içeriği: ya doğrudan `mxGraphModel` ya da base64(deflate(urlencode(xml))). */
function graphModel(root: El): El {
  if (root.name === 'mxGraphModel') return root
  if (root.name !== 'mxfile') return fail('not_drawio')
  const diagram = find(root, 'diagram')
  if (!diagram) return fail('not_drawio')
  const direct = find(diagram, 'mxGraphModel')
  if (direct) return direct
  const b64 = diagram.text.replace(/\s+/g, '')
  if (!b64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return fail('not_drawio')
  let xml: string
  try {
    const raw = inflateRawSync(Buffer.from(b64, 'base64'), { maxOutputLength: DRAWIO_LIMITS.inflated }).toString('utf8')
    xml = decodeURIComponent(raw)
  } catch (e) {
    return fail(e instanceof RangeError || /larger than|maxOutputLength/i.test(String((e as Error).message)) ? 'too_large' : 'invalid_compressed')
  }
  const inner = parseXml(xml)
  return inner.name === 'mxGraphModel' ? inner : fail('not_drawio')
}

const clean = (s: string, max = DIAGRAM_LIMITS.label): string =>
  s
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)

/** Etiket HTML olabilir: etiketler atılır, kalan metin düz metin olur. */
const labelOf = (v: string): string => clean(decode(v.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, ''), true))
const num = (v: string | undefined): number => {
  const n = Number(v)
  return Number.isFinite(n) ? Math.max(-1e6, Math.min(1e6, n)) : 0
}

interface Cell {
  id: string
  label: string
  style: string
  vertex: boolean
  edge: boolean
  parent: string
  source: string
  target: string
  x: number
  y: number
  w: number
  h: number
}

function cellsOf(model: El): Cell[] {
  const rootEl = find(model, 'root')
  if (!rootEl) return fail('not_drawio')
  const out: Cell[] = []
  for (const k of rootEl.kids) {
    const wrapped = k.name === 'object' || k.name === 'UserObject'
    const c = wrapped ? find(k, 'mxCell') : k.name === 'mxCell' ? k : undefined
    if (!c) continue
    const id = (wrapped ? k.attrs.id : c.attrs.id) ?? ''
    if (!id) continue
    const geo = find(c, 'mxGeometry')
    out.push({
      id,
      label: wrapped ? (k.attrs.label ?? '') : (c.attrs.value ?? ''),
      style: c.attrs.style ?? '',
      vertex: c.attrs.vertex === '1',
      edge: c.attrs.edge === '1',
      parent: c.attrs.parent ?? '',
      source: c.attrs.source ?? '',
      target: c.attrs.target ?? '',
      x: num(geo?.attrs.x),
      y: num(geo?.attrs.y),
      w: num(geo?.attrs.width),
      h: num(geo?.attrs.height),
    })
  }
  return out
}

const idPart = (s: string): string => s.replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 56) || 'x'

export function drawioToDiagram(text: string): Body {
  if (text.length > DRAWIO_LIMITS.xml) fail('too_large')
  const cells = cellsOf(graphModel(parseXml(text)))
  const byId = new Map(cells.map((c) => [c.id, c]))
  const verts = cells.filter((c) => c.vertex)
  if (verts.length === 0) fail('no_shapes')
  if (verts.length > DIAGRAM_LIMITS.nodes) fail('too_many_nodes')

  const used = new Set<string>()
  const idMap = new Map<string, string>()
  for (const c of verts) {
    let id = `dx-${idPart(c.id)}`
    for (let i = 2; used.has(id); i++) id = `dx-${idPart(c.id)}-${i}`
    used.add(id)
    idMap.set(c.id, id)
  }
  const isGroup = (c: Cell): boolean => /(^|;)(swimlane|group)(;|=|$)/.test(c.style) && verts.some((v) => v.parent === c.id)

  /** Mutlak konum: üst köşeler (grup dışı üst şekiller dahil) toplanır; sonsuz döngüye karşı sınırlı. */
  const abs = (c: Cell): { x: number; y: number } => {
    let x = c.x
    let y = c.y
    let p = byId.get(c.parent)
    for (let i = 0; p && p.vertex && i < MAX_DEPTH; i++) {
      x += p.x
      y += p.y
      p = byId.get(p.parent)
    }
    return { x, y }
  }

  const nodes: Node[] = verts.map((c) => {
    const pos = abs(c)
    const parent = byId.get(c.parent)
    const grp = isGroup(c)
    const kind: Node['kind'] = /rhombus/.test(c.style) ? 'karar' : /cylinder|shape=datastore/.test(c.style) ? 'veri' : 'süreç'
    return {
      id: idMap.get(c.id)!,
      label: labelOf(c.label) || (grp ? 'Grup' : 'Düğüm'),
      kind,
      status: null,
      x: Math.round(pos.x),
      y: Math.round(pos.y),
      ...(grp ? { shape: 'grup' as const, w: Math.max(10, Math.min(5000, Math.round(c.w) || 320)), h: Math.max(10, Math.min(5000, Math.round(c.h) || 180)) } : {}),
      ...(parent && parent.vertex && isGroup(parent) ? { parentId: idMap.get(parent.id)! } : {}),
    }
  })
  nodes.sort((a, b) => Number(b.shape === 'grup') - Number(a.shape === 'grup'))

  const edges: Edge[] = []
  const eused = new Set<string>()
  for (const c of cells.filter((x) => x.edge)) {
    const s = idMap.get(c.source)
    const t = idMap.get(c.target)
    if (!s || !t) continue // sarkan kenar: bir ucu şekil değil ya da yok
    if (edges.length >= DIAGRAM_LIMITS.edges) fail('too_many_edges')
    let id = `de-${idPart(c.id)}`
    for (let i = 2; eused.has(id); i++) id = `de-${idPart(c.id)}-${i}`
    eused.add(id)
    const label = labelOf(c.label)
    edges.push({ id, source: s, target: t, ...(label ? { label } : {}) })
  }
  return { nodes, edges, steps: [] }
}

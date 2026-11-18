import { repo } from '../../repo'
import { unwrap } from '../../data/records'
import { sanitizeSvgString, svgDataUrl } from './svgSanitize'

// WP-5: ```mermaid ve ```dot bloklarını SVG'ye çevirir, süzer, veri adresi olarak verir. Betik yolu yok: mermaid `strict` güvenlik düzeyinde
// ve eval'siz paketten gelir; dot sunucuda çizilir (tarayıcı CSP'si WASM'a izin vermez). Sonuç `<img>` ile gösterilir.

export const DIAGRAM_SRC_MAX = 8000
export type DiagramKind = 'mermaid' | 'dot'

let chain: Promise<unknown> = Promise.resolve()
/** mermaid tek geçici DOM düğümü kullanır; çizimleri sıraya koy. */
const serial = <T>(fn: () => Promise<T>): Promise<T> => {
  const next = chain.then(fn, fn)
  chain = next.catch(() => undefined)
  return next
}

let mermaidReady: Promise<typeof import('mermaid').default> | null = null
async function loadMermaid() {
  mermaidReady ??= import('mermaid').then((m) => {
    m.default.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      htmlLabels: false,
      flowchart: { htmlLabels: false },
      theme: 'neutral',
      fontFamily: 'sans-serif',
      suppressErrorRendering: true,
    })
    return m.default
  })
  return mermaidReady
}

/**
 * Katı CSP (`style-src 'self'`) satır içi `<style>` öğesini ve `style=""` özniteliğini engeller; mermaid ikisini de geçici DOM'da üretir.
 * Çizim süresince: `style` özniteliği CSSOM'a (`style.cssText`, CSP dışı) yönlendirilir; `<style>` öğesi yerine CSS'i bir öznitelikte
 * tutan boş `<g>` verilir ve çıktı SVG dizesinde `<style>`'a geri çevrilir (SVG yalnız `<img>` içinde gösterilir; orada CSP uygulanmaz).
 */
const SVG_NS = 'http://www.w3.org/2000/svg'
const CSS_ATTR = 'data-mmd-css'
async function withCspShims<T>(run: () => Promise<T>): Promise<T> {
  const proto = Element.prototype
  const setAttr = proto.setAttribute
  const create = document.createElement
  const createNS = document.createElementNS
  const standIn = (): Element => {
    const g = createNS.call(document, SVG_NS, 'g')
    let css = ''
    const put = (v: string) => {
      css = v
      setAttr.call(g, CSS_ATTR, v)
    }
    Object.defineProperty(g, 'innerHTML', { configurable: true, get: () => css, set: (v: string) => put(String(v)) })
    Object.defineProperty(g, 'textContent', { configurable: true, get: () => css, set: (v: string | null) => put(String(v ?? '')) })
    g.appendChild = (<T extends Node>(n: T): T => {
      if (n.nodeType === 3) put(css + (n as unknown as Text).data)
      return n
    }) as typeof g.appendChild
    return g
  }
  proto.setAttribute = function (this: Element, name: string, value: string) {
    if (String(name).toLowerCase() === 'style' && 'style' in this) (this as HTMLElement).style.cssText = String(value)
    else setAttr.call(this, name, value)
  }
  document.createElement = function (this: Document, tag: string, opts?: ElementCreationOptions) {
    return String(tag).toLowerCase() === 'style' ? standIn() : create.call(this, tag, opts)
  } as typeof document.createElement
  document.createElementNS = function (this: Document, ns: string | null, tag: string, opts?: ElementCreationOptions) {
    return String(tag).toLowerCase() === 'style' ? standIn() : createNS.call(this, ns, tag, opts)
  } as typeof document.createElementNS
  try {
    return await run()
  } finally {
    proto.setAttribute = setAttr
    document.createElement = create
    document.createElementNS = createNS
  }
}

const unescapeAttr = (v: string) => v.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&amp;/g, '&')
const restoreStyles = (svg: string) => svg.replace(new RegExp(`<g\\b[^>]*?\\s${CSS_ATTR}="([^"]*)"[^>]*>\\s*</g>`, 'g'), (_m, css: string) => `<style>${unescapeAttr(css)}</style>`)

let seq = 0
async function mermaidSvg(source: string): Promise<string> {
  const mermaid = await loadMermaid()
  const { svg } = await withCspShims(() => mermaid.render(`mmd-${++seq}`, source))
  return restoreStyles(svg)
}

const cache = new Map<string, string>()

/** Başarıda `data:image/svg+xml;base64,…`; hatada Error (Türkçe ileti). */
export async function renderDiagram(kind: DiagramKind, source: string): Promise<string> {
  const key = `${kind}\0${source}`
  const hit = cache.get(key)
  if (hit) return hit
  if (source.length > DIAGRAM_SRC_MAX) throw new Error(`Diyagram kaynağı ${DIAGRAM_SRC_MAX} karakteri aşıyor.`)
  let raw: string
  try {
    raw = kind === 'mermaid' ? await serial(() => mermaidSvg(source)) : (await unwrap(repo.docs.renderDot(source))).svg
  } catch (e) {
    throw new Error(kind === 'mermaid' ? 'Mermaid kaynağı çizilemedi (sözdizimi hatası olabilir).' : 'Dot kaynağı çizilemedi (sözdizimi hatası olabilir).', { cause: e })
  }
  const url = svgDataUrl(sanitizeSvgString(raw))
  if (cache.size > 100) cache.clear()
  cache.set(key, url)
  return url
}

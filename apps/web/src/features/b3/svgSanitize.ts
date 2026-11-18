/**
 * WP-5: SVG süzgeci (savunma derinliği). Çizilen SVG (mermaid ya da sunucudaki dot çıktısı) `<img src="data:image/svg+xml…">` ile
 * gösterilir: tarayıcı görüntü belgesinde betik çalıştırmaz ve dış kaynak yüklemez; bu süzgeç yine de yalnız izinli etiket ve
 * öznitelikleri bırakır. DOM'a/innerHTML'e HİÇ yazılmaz (Trusted Types ilkesi `default` svg'yi zaten reddeder); dize düzeyinde çalışır.
 */
const TAGS = new Set([
  'svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'defs', 'lineargradient', 'radialgradient', 'stop', 'clippath', 'mask', 'marker', 'pattern', 'symbol', 'title', 'desc', 'style',
])
const DROP_WITH_CONTENT = /<(script|foreignObject|iframe|object|embed|animate|animateTransform|animateMotion|set|image|use|a|audio|video)\b[\s\S]*?(?:<\/\1\s*>|\/>|$)/gi
const ATTR_OK = /^(?!on)[a-z][a-z0-9:_-]*$/i
const ATTR_DROP = new Set(['href', 'xlink:href', 'src', 'srcdoc', 'formaction', 'action'])
const TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>|<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>/g
const ATTR_RE = /([a-zA-Z_:][-\w:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g

const BAD_VALUE = /javascript:|data:|expression\s*\(|@import|url\(\s*(?!['"]?#)/i
const esc = (v: string) => v.replace(/&(?![a-zA-Z0-9#]+;)/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escText = (v: string) => v.replace(/&(?![a-zA-Z0-9#]+;)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export class SvgRejected extends Error {}

export function sanitizeSvgString(input: string): string {
  const start = input.search(/<svg[\s>]/i)
  const end = input.toLowerCase().lastIndexOf('</svg>')
  if (start < 0 || end < start) throw new SvgRejected('not_svg')
  const s = input.slice(start, end + 6).replace(DROP_WITH_CONTENT, '')
  let out = ''
  let last = 0
  let inStyle = false
  for (const m of s.matchAll(TAG_RE)) {
    const text = s.slice(last, m.index)
    out += inStyle ? text.replace(/</g, '') : escText(text)
    last = m.index + m[0].length
    const [, close, rawName, rawAttrs, selfClose] = m
    if (!rawName) continue // yorum, CDATA, işlem yönergesi
    const name = rawName.toLowerCase()
    if (!TAGS.has(name)) continue
    if (close) {
      out += `</${rawName}>`
      if (name === 'style') inStyle = false
      continue
    }
    let attrs = ''
    for (const a of (rawAttrs ?? '').matchAll(ATTR_RE)) {
      const k = a[1]!
      const v = a[2] ?? a[3] ?? a[4] ?? ''
      if (!ATTR_OK.test(k) || ATTR_DROP.has(k.toLowerCase()) || BAD_VALUE.test(v)) continue
      attrs += ` ${k}="${esc(v)}"`
    }
    out += `<${rawName}${attrs}${selfClose ? '/' : ''}>`
    if (name === 'style' && !selfClose) inStyle = true
  }
  out += escText(s.slice(last))
  // <style> içeriği: dış kaynak/yürütme izi varsa içeriği at.
  out = out.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (all, css: string) => (BAD_VALUE.test(css) ? '' : all))
  if (!/^<svg[\s>]/i.test(out) || !/<\/svg>\s*$/i.test(out)) throw new SvgRejected('not_svg')
  if (!/xmlns=/.test(out.slice(0, 200))) out = out.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"')
  return out
}

/** UTF-8 güvenli base64 veri adresi. */
export function svgDataUrl(svg: string): string {
  const bytes = new TextEncoder().encode(svg)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return `data:image/svg+xml;base64,${btoa(bin)}`
}

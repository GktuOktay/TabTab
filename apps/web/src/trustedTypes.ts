/**
 * Trusted Types (`require-trusted-types-for 'script'`, deploy/Caddyfile): TipTap/ProseMirror HTML dizesini `DOMParser`/`innerHTML`
 * ile çözer; bu eşlenikler TrustedHTML ister. Yalnız `default` ilkesi tanımlanır ve yalnız `createHTML` sağlar:
 * dize, dar bir izin listesiyle (etiket + öznitelik) süzülür; listede olmayan etiket atılır (içeriği düz metin kalır),
 * `script`/`style` blokları içeriğiyle düşer, `on*`/`style`/`src` öznitelikleri yoktur, `href` yalnız http(s)/mailto/göreli.
 * `createScript`/`createScriptURL` TANIMLI DEĞİL: Function/eval/script URL bloklu kalır (kod yolu yok).
 */
const TAGS = new Set(['body', 'p', 'br', 'hr', 'strong', 'b', 'em', 'i', 's', 'u', 'code', 'pre', 'blockquote', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'a', 'span', 'div', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'colgroup', 'col', 'mark', 'label', 'input'])
const ATTRS = new Set(['href', 'data-type', 'data-id', 'data-label', 'data-key', 'data-tone', 'data-checked', 'colspan', 'rowspan', 'start', 'type', 'checked', 'class'])
const SAFE_HREF = /^(https?:|mailto:|[/#])/i

const escAttr = (v: string) => v.replace(/&(?![a-zA-Z0-9#]+;)/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|<!--[\s\S]*?-->/g
const ATTR_RE = /([a-zA-Z_:][-\w:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g

export function sanitizeHtml(input: string): string {
  const s = input.replace(/<(script|style|iframe|object|embed|template|noscript|svg|math)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
  let out = ''
  let last = 0
  for (const m of s.matchAll(TAG_RE)) {
    out += s.slice(last, m.index).replace(/</g, '&lt;')
    last = m.index + m[0].length
    const [, close, rawName, rawAttrs] = m
    if (!rawName) continue // yorum
    const name = rawName.toLowerCase()
    if (!TAGS.has(name)) continue
    if (close) {
      out += `</${name}>`
      continue
    }
    let attrs = ''
    for (const a of (rawAttrs ?? '').matchAll(ATTR_RE)) {
      const k = a[1]!.toLowerCase()
      const v = a[2] ?? a[3] ?? a[4] ?? ''
      if (!ATTRS.has(k)) continue
      if (k === 'href' && !SAFE_HREF.test(v.trim())) continue
      if (k === 'type' && !(name === 'input' && v.toLowerCase() === 'checkbox')) continue
      if (k === 'class' && !(name === 'code' && /^language-[\w-]{1,20}$/.test(v))) continue // kod bloğu dili (TipTap CodeBlock); başka sınıf yok
      attrs += ` ${k}="${escAttr(v)}"`
    }
    out += `<${name}${attrs}>`
  }
  return out + s.slice(last).replace(/</g, '&lt;')
}

export function installTrustedTypes(): void {
  const tt = (globalThis as { trustedTypes?: { createPolicy(name: string, rules: { createHTML(s: string): string }): unknown } }).trustedTypes
  if (!tt) return
  try {
    tt.createPolicy('default', { createHTML: sanitizeHtml })
  } catch {
    /* ilke zaten var (sıcak yeniden yükleme): yok say */
  }
}

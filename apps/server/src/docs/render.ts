import { instance, type Viz } from '@viz-js/viz'
import { ContentError, sanitizeSvg } from '../content/sanitize.js'
import { validation } from '../core/errors.js'

// WP-5: Graphviz dot → SVG, sunucuda. İstemci CSP'si `wasm-unsafe-eval` vermez; bu yüzden WASM tarayıcıda çalışmaz.
// Çıktı `sanitizeSvg` ile süzülür (izinli etiket/öznitelik listesi; betik, dış kaynak, foreignObject yok).

let viz: Promise<Viz> | null = null

export async function renderDot(source: string): Promise<string> {
  viz ??= instance()
  let raw: string
  try {
    raw = (await viz).renderString(source, { format: 'svg', engine: 'dot' })
  } catch {
    throw validation({ path: 'source', code: 'dot_syntax' })
  }
  try {
    return sanitizeSvg(raw).text
  } catch (e) {
    if (e instanceof ContentError) throw validation({ path: 'source', code: 'dot_syntax' })
    throw e
  }
}

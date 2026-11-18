import { describe, expect, it } from 'vitest'
import { sanitizeHtml } from './trustedTypes'

describe('sanitizeHtml (Trusted Types default ilkesi)', () => {
  it('izinli etiket ve öznitelikleri korur', () => {
    const h = '<body><p>a <strong>b</strong> <a href="https://x.dev/y">l</a></p><span data-type="mention" data-id="CEO">@CEO</span></body>'
    expect(sanitizeHtml(h)).toBe(h)
  })
  it('script/style bloklarını, olay işleyicileri ve tehlikeli href değerlerini atar', () => {
    expect(sanitizeHtml('<p onclick="x()">a</p><script>alert(1)</script><style>p{}</style>')).toBe('<p>a</p>')
    expect(sanitizeHtml('<a href="javascript:alert(1)">t</a>')).toBe('<a>t</a>')
    expect(sanitizeHtml('<img src=x onerror=alert(1)>t')).toBe('t')
  })
  it('izin dışı etiketin içeriğini düz metin bırakır, serseri < kaçırılır', () => {
    expect(sanitizeHtml('<font color=red>x</font> 1 < 2')).toBe('x 1 &lt; 2')
  })
})

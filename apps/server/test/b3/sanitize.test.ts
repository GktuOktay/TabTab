import { describe, expect, it } from 'vitest'
import { ContentError, isSafeUrl, markdownPlainText, sanitizeMarkdown, sanitizeSvg, sanitizeTiptap } from '../../src/content/sanitize.js'

// KA-B3-6: XSS test vektörleri süzülür (markdown, TipTap, SVG) ve zararsız içerik bozulmaz.

const md = (s: string): string => sanitizeMarkdown(s).text

describe('bağlantı hedefi şema izin listesi', () => {
  it.each([
    ['https://example.com/a?b=c#d', true],
    ['http://example.com', true],
    ['mailto:a@b.co', true],
    ['tel:+90555', true],
    ['/api/v1/files/abc', true],
    ['../rel/path.md', true],
    ['#baslik', true],
    ['', true],
    ['javascript:alert(1)', false],
    ['JaVaScRiPt:alert(1)', false],
    ['  javascript:alert(1)', false],
    ['java\tscript:alert(1)', false],
    ['java\nscript:alert(1)', false],
    ['&#106;avascript:alert(1)', false],
    ['&#x6A;avascript:alert(1)', false],
    ['&#0000106avascript:alert(1)', false],
    ['javascript&colon;alert(1)', false],
    ['jav&Tab;ascript:alert(1)', false],
    ['&amp;#106;avascript:alert(1)', false],
    ['data:text/html;base64,PHNjcmlwdD4=', false],
    ['vbscript:msgbox(1)', false],
    ['file:///etc/passwd', false],
    ['\u0000javascript:alert(1)', false],
    ['​javascript:alert(1)', false],
    ['javascript\\:alert(1)', false],
  ])('%j -> %s', (u, ok) => {
    expect(isSafeUrl(u)).toBe(ok)
  })
})

describe('markdown süzme', () => {
  const VECTORS = [
    '<script>alert(1)</script>',
    '<SCRIPT SRC=//evil.example/x.js></SCRIPT>',
    '<img src=x onerror=alert(1)>',
    '<img src="x" onerror="alert(1)"/>',
    '<svg onload=alert(1)>',
    '<svg><script>alert(1)</script></svg>',
    '<iframe src="javascript:alert(1)"></iframe>',
    '<iframe src=//evil.example></iframe>',
    '<object data="x"></object><embed src="x">',
    '<a href="javascript:alert(1)">tıkla</a>',
    '<a href=" jav&#x09;ascript:alert(1)">tıkla</a>',
    '<body onload=alert(1)>',
    '<div onmouseover="alert(1)">x</div>',
    '<scr<script>ipt>alert(1)</scr</script>ipt>',
    '<<script>script>alert(1)<</script>/script>',
    '<!-- <script>alert(1)</script> -->',
    '<!--><script>alert(1)</script>-->',
    '<![CDATA[<script>alert(1)</script>]]>',
    '<?php echo 1; ?>',
    '<math><mi xlink:href="data:x,<script>alert(1)</script>">',
    '<form action="javascript:alert(1)"><button>x</button></form>',
    '<img src=x onerror=alert(1)',
    '<a href="x" title="a>b" onclick="alert(1)">x</a>',
    '<style>@import "javascript:alert(1)"</style>',
    '<meta http-equiv="refresh" content="0;url=javascript:alert(1)">',
    '<base href="javascript:alert(1)//">',
    '<link rel=stylesheet href="javascript:alert(1)">',
    '<details open ontoggle=alert(1)>x</details>',
  ]
  it.each(VECTORS)('vektör etkisizleşir: %s', (v) => {
    const out = md(`önce\n${v}\nsonra`)
    // Hiçbir etiket başlangıcı, olay özniteliği ya da kaçış kalmamalı.
    expect(out).not.toMatch(/<\s*(script|img|iframe|svg|a|math|object|embed|body|div|form|style|meta|base|link|button)\b/i)
    expect(out).not.toMatch(/<\s*details[^>]*\son/i)
    expect(out).not.toMatch(/<[^>]*\bon\w+\s*=/i)
    expect(out).not.toMatch(/<(?!\/?(?:details|summary|kbd|br|sub|sup|mark|u|s|ins|del|abbr)>)[a-z!?/]/i)
    // Süzmeden sonra tekrar süzmek değişiklik üretmez (kararlı).
    expect(md(out)).toBe(out)
  })

  it.each([
    ['[x](javascript:alert(1))', '[x](#)'],
    ['[x](  JaVaScRiPt:alert(1))', '[x](  #)'],
    ['![x](javascript:alert(1))', '![x](#)'],
    ['[x](&#106;avascript:alert(1))', '[x](#)'],
    ['[x](javascript&colon;alert(1))', '[x](#)'],
    ['[x](data:text/html;base64,PHNjcmlwdD4=)', '[x](#)'],
    ['[x](<javascript:alert(1)>)', '[x](#)'],
    ['[x](https://ok.example "başlık")', '[x](https://ok.example "başlık")'],
    ['[x](https://ok.example/a_(b))', '[x](https://ok.example/a_(b))'],
    ['[x]: javascript:alert(1)', '[x]: #'],
    ['[x]: <vbscript:foo>', '[x]: #'],
    ['  [x]: https://ok.example', '  [x]: https://ok.example'],
    ['<javascript:alert(1)>', ''],
    ['<https://ok.example/x>', '<https://ok.example/x>'],
    ['<me@ok.example>', '<me@ok.example>'],
  ])('bağlantı: %j', (input, expected) => {
    expect(md(input)).toBe(expected)
  })

  it('zararsız içerik bozulmaz: kod blokları, satır içi kod, alıntı, izinli etiketler, tablolar', () => {
    const safe = [
      '# Başlık',
      '',
      '> alıntı **kalın** _italik_',
      '',
      '| a | b |',
      '|---|---|',
      '| 1 | 2 |',
      '',
      '```html',
      '<script>alert("kod örneği")</script>',
      '<img src=x onerror=alert(1)>',
      '```',
      '',
      '~~~',
      '<b>tilde çit</b>',
      '~~~',
      '',
      'Satır içi `<script>x</script>` ve ``<img onerror=1>`` kod.',
      '',
      '<details><summary>Ayrıntı</summary>içerik <kbd>Ctrl</kbd>+<kbd>K</kbd></details>',
      '',
      'Çizgi<br>kırılımı ve [bağ](https://ok.example) ve ![görsel](/api/v1/files/abc)',
      '- [ ] görev',
      'a < b ve c > d',
    ].join('\n')
    const r = sanitizeMarkdown(safe)
    expect(r.text).toBe(safe)
    expect(r.changed).toBe(false)
  })

  it('kapanmamış kod çiti sonuna kadar korunur; sonrası süzülür', () => {
    const out = md('<script>1</script>\n```\n<script>kalır</script>')
    expect(out).toBe('1\n```\n<script>kalır</script>')
  })

  it('NFC ve satır sonu normalleştirilir; changed yalnız süzme için true', () => {
    expect(sanitizeMarkdown('a\r\nb')).toEqual({ text: 'a\nb', changed: false })
    expect(sanitizeMarkdown('<script>x</script>').changed).toBe(true)
  })

  it('FTS düz metni: biçim ve etiket işaretleri atılır', () => {
    expect(markdownPlainText('# Başlık\n\n**kalın** [bağ](https://x.example) `kod` <kbd>k</kbd>')).toBe('Başlık kalın bağ kod k')
  })
})

describe('TipTap JSON süzme', () => {
  const doc = (content: unknown[]): string => JSON.stringify({ type: 'doc', content })
  const para = (text: string, marks?: unknown[]) => ({ type: 'paragraph', content: [{ type: 'text', text, ...(marks ? { marks } : {}) }] })

  it('javascript: bağlantı işareti düşer, https kalır; metin korunur', () => {
    const r = sanitizeTiptap(doc([para('kötü', [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }]), para('iyi', [{ type: 'link', attrs: { href: 'https://ok.example', onclick: 'x' } }])]))
    const j = JSON.parse(r.text)
    expect(j.content[0].content[0]).toEqual({ type: 'text', text: 'kötü' })
    expect(j.content[1].content[0].marks).toEqual([{ type: 'link', attrs: { href: 'https://ok.example' } }])
    expect(r.changed).toBe(true)
    expect(r.plain).toBe('kötü iyi')
  })

  it('bilinmeyen düğüm tipleri (html, script), bilinmeyen öznitelikler ve tehlikeli görsel kaynağı silinir', () => {
    const r = sanitizeTiptap(
      doc([
        { type: 'html', content: [{ type: 'text', text: '<script>alert(1)</script>' }] },
        { type: 'image', attrs: { src: 'javascript:alert(1)', alt: 'a', onerror: 'x' } },
        { type: 'image', attrs: { src: 'data:image/svg+xml,<svg onload=1>', alt: 'b' } },
        { type: 'image', attrs: { src: '/api/v1/files/abc', alt: 'ok', style: 'x' } },
        { type: 'heading', attrs: { level: 2, id: 'x' }, content: [{ type: 'text', text: 'H' }] },
      ]),
    )
    const j = JSON.parse(r.text)
    expect(JSON.stringify(j)).not.toMatch(/script|javascript|onerror|data:|style/)
    expect(j.content.map((n: { type: string }) => n.type)).toEqual(['image', 'image', 'image', 'heading'])
    expect(j.content[2].attrs).toEqual({ src: '/api/v1/files/abc', alt: 'ok' })
    expect(j.content[3].attrs).toEqual({ level: 2 })
  })

  it('geçersiz JSON, doc olmayan kök ve derinlik bombası reddedilir', () => {
    expect(() => sanitizeTiptap('{')).toThrow(ContentError)
    expect(() => sanitizeTiptap('{"type":"paragraph"}')).toThrow(ContentError)
    let deep: unknown = { type: 'paragraph' }
    for (let i = 0; i < 60; i++) deep = { type: 'blockquote', content: [deep] }
    expect(() => sanitizeTiptap(JSON.stringify({ type: 'doc', content: [deep] }))).toThrow(/too_deep/)
  })
})

describe('SVG süzme', () => {
  it('script, olay işleyicileri, foreignObject, bağlantılar, style ve dış url() kalkar; çizim öğeleri kalır', () => {
    const dirty = `<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x "y">]>
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" onload="alert(1)">
        <script>alert(1)</script>
        <style>*{background:url(javascript:alert(1))}</style>
        <rect width="5" height="5" fill="red" onclick="alert(1)" style="fill:url(javascript:1)"/>
        <circle cx="5" cy="5" r="2" fill="url(http://evil.example/x.svg#a)"/>
        <a href="javascript:alert(1)"><text x="1" y="2">metin</text></a>
        <foreignObject><div xmlns="http://www.w3.org/1999/xhtml"><script>alert(2)</script></div></foreignObject>
        <image href="https://evil.example/t.png"/>
        <use xlink:href="data:image/svg+xml;base64,PHN2Zz4="/>
        <path d="M0 0L5 5" stroke="#000"/>
      </svg>`
    const r = sanitizeSvg(dirty)
    expect(r.changed).toBe(true)
    expect(r.text).not.toMatch(/script|onload|onclick|foreignObject|<style|<a\b|<image|<use|href|javascript|evil\.example|DOCTYPE|ENTITY|<\?xml/i)
    expect(r.text).toMatch(/^<svg\b/)
    expect(r.text).toMatch(/<rect /)
    expect(r.text).toMatch(/<path d="M0 0L5 5"/)
    expect(r.text).toMatch(/<text x="1" y="2">metin<\/text>/)
    // kararlı
    expect(sanitizeSvg(r.text).text).toBe(r.text)
  })

  it('zararsız SVG değişmez; SVG olmayan ya da boş çıktı reddedilir', () => {
    const ok = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><rect width="4" height="4" fill="#123456"></rect></svg>'
    expect(sanitizeSvg(ok)).toEqual({ text: ok, changed: false })
    expect(() => sanitizeSvg('<html><body>x</body></html>')).toThrow(ContentError)
    expect(() => sanitizeSvg('<script>alert(1)</script>')).toThrow(ContentError)
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { sanitizeSvgString, svgDataUrl } from './svgSanitize'
import { buildResolver, filterTargets, wikiToMarkdown, type WikiTarget } from './wiki'

// WP-5: markdown + diyagram + [[bağ]] güvenliği. mermaid jsdom'da çizim yapamaz (getBBox yok): modül taklit edilir, çıktı hâlâ süzülür.
const EVIL_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)" viewBox="0 0 10 10"><script>alert(2)</script><foreignObject><div onclick="x()">h</div></foreignObject>' +
  '<a href="javascript:alert(3)">tık</a><rect width="5" height="5" onmouseover="alert(4)" fill="url(http://evil.test/x)"/><image href="http://evil.test/i.png"/><use href="#a"/>' +
  '<style>@import url(http://evil.test/x.css); .a{fill:red}</style><text x="1" y="2">güvenli &lt;metin&gt;</text></svg>'

const mermaid = vi.hoisted(() => ({ render: vi.fn(), initialize: vi.fn() }))
vi.mock('mermaid', () => ({ default: mermaid }))
const dotRender = vi.hoisted(() => vi.fn())
vi.mock('../../repo', async (orig) => ({ ...(await orig<typeof import('../../repo')>()), repo: { docs: { renderDot: dotRender } } }))

const T: WikiTarget[] = [
  { kind: 'doc', id: 'D1', key: 'SR-DOK1', title: 'Mimari notu' },
  { kind: 'issue', id: 'I1', key: 'SR-12', title: 'Giriş hatası' },
  { kind: 'spec', id: 'S1', key: 'spec-0001', title: 'Giriş spec' },
]

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('svgSanitize', () => {
  it('betik, olay özniteliği, foreignObject, dış kaynak ve javascript: kalmaz; güvenli içerik kalır', () => {
    const out = sanitizeSvgString(EVIL_SVG)
    expect(out).not.toMatch(/<script|onload|onclick|onmouseover|foreignObject|javascript:|evil\.test|<image|<use|<a[\s>]|@import/i)
    expect(out).toContain('<rect')
    expect(out).toContain('güvenli &lt;metin&gt;')
    expect(out).toMatch(/^<svg/)
  })
  it('svg olmayan girdi reddedilir; veri adresi geri çözülür', () => {
    expect(() => sanitizeSvgString('<div>x</div>')).toThrow()
    const url = svgDataUrl('<svg xmlns="http://www.w3.org/2000/svg"><text>ğüşiöç</text></svg>')
    expect(url.startsWith('data:image/svg+xml;base64,')).toBe(true)
    expect(new TextDecoder().decode(Uint8Array.from(atob(url.split(',')[1]!), (c) => c.charCodeAt(0)))).toContain('ğüşiöç')
  })
})

describe('wiki', () => {
  const resolve = buildResolver(T)
  it('anahtar ve başlıkla çözülür; kod çiti/satır içi kod dokunulmaz; çözülemeyen kaçışlı düz metin', () => {
    const md = 'a [[SR-DOK1]] b [[giriş   HATASI|işe]] c [[yok]]\n`[[SR-DOK1]]`\n```\n[[SR-DOK1]]\n```'
    expect(wikiToMarkdown(md, resolve)).toBe('a [SR-DOK1](/belgeler/D1) b [işe](/isler/I1) c \\[\\[yok\\]\\]\n`[[SR-DOK1]]`\n```\n[[SR-DOK1]]\n```')
    expect(wikiToMarkdown('[[spec-0001]]', resolve)).toBe('[spec-0001](/specler/S1)')
  })
  it('etiketteki markdown/HTML kaçırılır', () => {
    expect(wikiToMarkdown('[[SR-DOK1|<img src=x onerror=1>]]', resolve)).toContain('\\<img')
  })
  it('öneri süzgeci anahtar ve başlıkta arar', () => {
    expect(filterTargets(T, 'giriş').map((t) => t.id)).toEqual(['I1', 'S1'])
    expect(filterTargets(T, 'sr-dok').map((t) => t.id)).toEqual(['D1'])
    expect(filterTargets(T, '').length).toBe(3)
  })
})

describe('MarkdownView', () => {
  const view = async (md: string) => {
    const { MarkdownView } = await import('./MarkdownView')
    return render(
      <MemoryRouter>
        <MarkdownView md={md} targets={T} testId="md" />
      </MemoryRouter>,
    )
  }

  it('XSS vektörleri: ham HTML, javascript: bağı, görsel, iframe, olay özniteliği çizilmez', async () => {
    const md = [
      '# Başlık',
      '<script>window.__pwned = 1</script>',
      '<img src=x onerror="window.__pwned = 2">',
      '<iframe src="http://evil.test"></iframe>',
      '[tıkla](javascript:window.__pwned=3)',
      '[veri](data:text/html,<script>alert(1)</script>)',
      '![resim](http://evil.test/x.png)',
      '<a href="javascript:alert(1)" onclick="alert(2)">ham</a>',
      '<svg onload="window.__pwned=4"></svg>',
      '[[SR-DOK1|x](javascript:window.__pwned=5)]]',
      '[iyi](https://example.com)',
    ].join('\n\n')
    const { container } = await view(md)
    const root = screen.getByTestId('md')
    expect(root.querySelector('script, iframe, svg, style, object, embed')).toBeNull()
    expect(root.querySelector('img')).toBeNull()
    expect(root.innerHTML).not.toMatch(/onerror|onclick|onload|javascript:|data:text/i)
    expect(container.querySelectorAll('a[href]')).toHaveLength(1)
    expect(container.querySelector('a[href]')?.getAttribute('rel')).toContain('noopener')
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined()
    expect(screen.getByRole('heading', { name: 'Başlık' })).toBeTruthy()
  })

  it('[[bağ]] uygulama içi bağa dönüşür; çözülemeyen bağ düz metin kalır', async () => {
    await view('Bkz [[SR-DOK1]] ve [[SR-12|şu iş]] ve [[bilinmeyen]]')
    expect(screen.getByRole('link', { name: 'SR-DOK1' }).getAttribute('href')).toBe('/belgeler/D1')
    expect(screen.getByRole('link', { name: 'şu iş' }).getAttribute('href')).toBe('/isler/I1')
    expect(screen.getByTestId('md').textContent).toContain('[[bilinmeyen]]')
  })

  it('görev listesi ve tablo (gfm) çizilir', async () => {
    await view('- [ ] bir\n- [x] iki\n\n| a | b |\n| - | - |\n| 1 | 2 |')
    expect(screen.getAllByRole('checkbox')).toHaveLength(2)
    expect(screen.getByRole('table')).toBeTruthy()
  })

  it('mermaid bloğu süzülmüş SVG görüntüsü olur (DOM\'a svg yazılmaz)', async () => {
    mermaid.render.mockResolvedValue({ svg: EVIL_SVG })
    await view('```mermaid\nflowchart LR\n  A --> B\n```')
    const img = (await screen.findByRole('img', { name: 'Mermaid diyagramı' })) as HTMLImageElement
    expect(img.src.startsWith('data:image/svg+xml;base64,')).toBe(true)
    const svg = new TextDecoder().decode(Uint8Array.from(atob(img.src.split(',')[1]!), (c) => c.charCodeAt(0)))
    expect(svg).not.toMatch(/<script|onload|foreignObject|javascript:|evil\.test/i)
    expect(screen.getByTestId('md').querySelector('svg:not([aria-hidden]), script')).toBeNull()
    expect(mermaid.initialize).toHaveBeenCalledWith(expect.objectContaining({ securityLevel: 'strict', htmlLabels: false }))
  })

  it('mermaid <style> ve style="" CSP-uyumlu üretilir (öğe/öznitelik DOM\'a yazılmaz) ve çıktıda <style> olarak geri gelir', async () => {
    let probe: { styleTag: string; styleAttr: string | null } | undefined
    mermaid.render.mockImplementation(async () => {
      const st = document.createElement('style')
      st.innerHTML = '.node > rect { fill: #eef; }'
      const holder = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      holder.appendChild(st)
      const box = document.createElement('div')
      box.setAttribute('style', 'max-width: 10px')
      probe = { styleTag: st.tagName.toLowerCase(), styleAttr: box.getAttribute('style') }
      return { svg: `<svg xmlns="http://www.w3.org/2000/svg">${holder.innerHTML}<text>x</text></svg>` }
    })
    const { renderDiagram } = await import('./diagramRender')
    const url = await renderDiagram('mermaid', 'graph TD\n  Q --> R')
    const svg = atob(url.split(',')[1]!)
    expect(probe?.styleTag).toBe('g')
    expect(svg).toContain('<style>.node > rect { fill: #eef; }</style>')
    expect(svg).not.toContain('data-mmd-css')
    expect(document.createElement('style').tagName).toBe('STYLE') // shim geri alındı
    const probeEl = document.createElement('div')
    probeEl.setAttribute('style', 'color: red')
    expect(probeEl.getAttribute('style')).toContain('red')
  })

  it('mermaid hatası: ileti ve kaynak düz metin; dot sunucudan gelir ve süzülür', async () => {
    mermaid.render.mockRejectedValue(new Error('Parse error <img src=x onerror=1>'))
    await view('```mermaid\ngeçersiz <b>x</b>\n```')
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('Mermaid kaynağı çizilemedi (sözdizimi hatası olabilir).')
    expect(screen.getByTestId('md').querySelector('b, img')).toBeNull()
    cleanup()

    dotRender.mockResolvedValue({ ok: true, data: { svg: EVIL_SVG } })
    await view('```dot\ndigraph { a -> b }\n```')
    const img = (await screen.findByRole('img', { name: 'Graphviz diyagramı' })) as HTMLImageElement
    await waitFor(() => expect(dotRender).toHaveBeenCalledWith('digraph { a -> b }'))
    expect(atob(img.src.split(',')[1]!)).not.toMatch(/<script|onload/)
  })
})

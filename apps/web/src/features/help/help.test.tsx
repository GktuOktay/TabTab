import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { GUIDES } from './guides'
import { Markdown } from './markdown'
import { classifyHref, parseMarkdown, slugify } from './parse'
import { searchGuides } from './search'
import { HelpPage } from './HelpPage'

const html = (md: string) => {
  const { container } = render(<MemoryRouter><Markdown blocks={parseMarkdown(md)} /></MemoryRouter>)
  return container
}

describe('markdown çizici', () => {
  it('başlık çapası: açık {#kimlik} ve Türkçe slug', () => {
    const b = parseMarkdown('## Token oluşturma {#token}\n\n## Güvenli bağlantı')
    expect(b[0]).toMatchObject({ kind: 'heading', id: 'token', text: 'Token oluşturma' })
    expect(b[1]).toMatchObject({ kind: 'heading', id: 'guvenli-baglanti' })
    expect(slugify('İşler ve Şifreler')).toBe('isler-ve-sifreler')
  })

  it('HTML ve script metni çalışmaz, düz metin olarak görünür', () => {
    const c = html('<img src=x onerror=alert(1)> ve <script>alert(1)</script>\n\n[x](javascript:alert(1))')
    expect(c.querySelector('img')).toBeNull()
    expect(c.querySelector('script')).toBeNull()
    expect(c.textContent).toContain('<script>alert(1)</script>')
    // javascript: bağlantısı tıklanabilir bir <a> olmaz
    expect(c.querySelector('a[href^="javascript"]')).toBeNull()
  })

  it('bağlantı sınıfları: iç, çapa, dış, depo dosyası', () => {
    expect(classifyHref('/yardim/sss#passkey')).toEqual({ kind: 'internal', to: '/yardim/sss#passkey' })
    expect(classifyHref('#token')).toEqual({ kind: 'anchor', hash: 'token' })
    expect(classifyHref('https://help.penpot.app/')).toEqual({ kind: 'external', href: 'https://help.penpot.app/' })
    expect(classifyHref('../../deploy/host/KURULUM.md')).toEqual({ kind: 'repo' })
    expect(classifyHref('data:text/html,x')).toEqual({ kind: 'repo' })
    const c = html('[dış](https://example.com/) ve [iç](/yardim/sss)')
    expect(c.querySelector('a[href="https://example.com/"]')?.getAttribute('rel')).toBe('noreferrer noopener')
    expect(c.querySelector('a[href="/yardim/sss"]')).not.toBeNull()
  })

  it('tablo, liste, kod bloğu ve satır içi işaretler', () => {
    const c = html('| A | B |\n|---|---|\n| `x` | **y** |\n\n- bir\n- iki\n\n```sh\necho "<b>"\n```')
    expect(c.querySelectorAll('th')).toHaveLength(2)
    expect(c.querySelector('td code')?.textContent).toBe('x')
    expect(c.querySelector('td strong')?.textContent).toBe('y')
    expect(c.querySelectorAll('li')).toHaveLength(2)
    expect(c.querySelector('pre code')?.textContent).toBe('echo "<b>"')
  })
})

describe('kılavuzlar', () => {
  it('tüm kılavuzlar derlenir ve gerçek token biçimi içermez', () => {
    expect(GUIDES.map((g) => g.slug)).toEqual(['kullanim', 'kurulum', 'sss', 'mcp-baglantisi', 'ajan-standardi', 'api-anahtarlari', 'gecis', 'tasima', 'runner', 'penpot'])
    for (const g of GUIDES) {
      expect(g.blocks.length, g.slug).toBeGreaterThan(5)
      const all = JSON.stringify(g.blocks)
      expect(all, g.slug).not.toMatch(/tt_agent_[0-9A-Z]{26}_/)
    }
  })

  it('SSS en az 20 soru içerir ve çapa kimlikleri tek', () => {
    const sss = GUIDES.find((g) => g.slug === 'sss')!
    expect(sss.sections.filter((s) => s.level === 3).length).toBeGreaterThanOrEqual(20)
    for (const g of GUIDES) {
      const ids = g.sections.map((s) => s.id)
      expect(new Set(ids).size, g.slug).toBe(ids.length)
    }
  })

  it('kılavuz içi bağlantıların hedef kılavuzu ve çapası var', () => {
    for (const g of GUIDES) {
      for (const m of JSON.stringify(g.blocks).matchAll(/\/yardim\/([a-z-]+)(?:#([a-z0-9-]+))?/g)) {
        const target = GUIDES.find((x) => x.slug === m[1])
        expect(target, `${g.slug} -> ${m[0]}`).toBeDefined()
        if (m[2]) expect(target!.sections.map((s) => s.id), `${g.slug} -> ${m[0]}`).toContain(m[2])
      }
    }
  })

  it('arama: Türkçe, çok sözcüklü, kılavuz ve bölüm döner', () => {
    const hits = searchGuides(GUIDES, 'PASSKEY kaybettim')
    expect(hits.length).toBeGreaterThan(0)
    expect(hits[0]).toMatchObject({ slug: 'sss', id: 'passkey-kayip' })
    expect(searchGuides(GUIDES, 'zzzzqqq')).toEqual([])
    expect(searchGuides(GUIDES, '   ')).toEqual([])
  })
})

describe('HelpPage', () => {
  const app = (path: string) => (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="yardim" element={<HelpPage />} />
        <Route path="yardim/:slug" element={<HelpPage />} />
      </Routes>
    </MemoryRouter>
  )

  it('varsayılan kullanım kılavuzu ve içindekiler', () => {
    render(app('/yardim'))
    expect(screen.getByRole('heading', { level: 1, name: 'Yardım' })).toBeTruthy()
    expect(screen.getByRole('heading', { level: 2, name: 'TabTab kullanım kılavuzu' })).toBeTruthy()
    const toc = screen.getByRole('navigation', { name: 'Yardım içindekiler' })
    expect(within(toc).getByRole('link', { name: 'MCP bağlantısı' }).getAttribute('href')).toBe('/yardim/mcp-baglantisi')
  })

  it('MCP kılavuzuna gider ve derin bağlantı başlığı vardır', async () => {
    render(app('/yardim'))
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Yardım içindekiler' })).getByRole('link', { name: 'MCP bağlantısı' }))
    expect(await screen.findByRole('heading', { level: 2, name: 'MCP bağlantısı' })).toBeTruthy()
    expect(document.getElementById('token')).not.toBeNull()
  })

  it('bilinmeyen kılavuz boş durum gösterir', () => {
    render(app('/yardim/yok'))
    expect(screen.getByText('Yardım sayfası bulunamadı')).toBeTruthy()
  })

  it('arama sonuçları listelenir ve sonuca tıklayınca kılavuz açılır', async () => {
    render(app('/yardim'))
    fireEvent.change(screen.getByRole('searchbox', { name: 'Yardımda ara' }), { target: { value: 'headersHelper' } })
    const results = await screen.findByRole('region', { name: 'Arama sonuçları' })
    fireEvent.click(within(results).getAllByRole('link')[0])
    expect(await screen.findByRole('article')).toBeTruthy()
  })
})

describe('yardım kurulum kapısı dışında', () => {
  it('/yardim/kurulum kurulum bitmeden de açılır (sihirbaza dönmez) ve Kuruluma dön bağlantısı gösterir', async () => {
    const { AppTree } = await import('../../app/App')
    const { SETUP_DONE_KEY } = await import('../setup/setupText')
    localStorage.removeItem(SETUP_DONE_KEY)
    const Where = () => <output data-testid="where">{useLocation().pathname}</output>
    render(
      <MemoryRouter initialEntries={['/yardim/kurulum']}>
        <AppTree />
        <Where />
      </MemoryRouter>,
    )
    expect(await screen.findByRole('heading', { name: 'Yardım' })).toBeTruthy()
    expect(screen.getByTestId('where').textContent).toBe('/yardim/kurulum')
    expect(screen.getByRole('link', { name: 'Kuruluma dön' }).getAttribute('href')).toBe('/baslangic')
  })
})

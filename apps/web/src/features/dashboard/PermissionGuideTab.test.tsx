import { render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { SCOPES } from '@tabtab/domain'
import { PermissionGuideTab, SCOPE_DESCRIPTION } from './PermissionGuideTab'
import { SettingsPage } from './SettingsPage'

afterEach(() => vi.restoreAllMocks())

describe('ayarlar > yetkiler (spec-0012)', () => {
  it('AC-1: üç bölüm başlığını gösterir', () => {
    render(<PermissionGuideTab />)
    for (const name of ['İnsan', 'Ajan', 'MCP araçları']) expect(screen.getByRole('heading', { name })).toBeTruthy()
  })

  it('AC-1: Ayarlar sayfasında "Yetkiler" sekmesi var ve ?t=yetkiler paneli açar', async () => {
    render(
      <MemoryRouter initialEntries={['/ayarlar?t=yetkiler']}>
        <Routes><Route path="ayarlar" element={<SettingsPage />} /></Routes>
      </MemoryRouter>,
    )
    const tab = screen.getByRole('tab', { name: 'Yetkiler' })
    expect(tab.getAttribute('aria-selected')).toBe('true')
    expect(await screen.findByRole('heading', { name: 'MCP araçları' }, { timeout: 4000 })).toBeTruthy()
  })

  it('AC-2: düğme, giriş alanı, form yok; ağ isteği yok', () => {
    const f = vi.fn()
    vi.stubGlobal('fetch', f)
    const { container } = render(<PermissionGuideTab />)
    expect(container.querySelectorAll('button, input, select, textarea, form').length).toBe(0)
    expect(f).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('insan tablosu: eylem satırı CEO, müşteri ve ek passkey sütunlarıyla', () => {
    render(<PermissionGuideTab />)
    const table = screen.getByRole('table', { name: /İnsan/ })
    expect(within(table).getByRole('columnheader', { name: 'Ek passkey' })).toBeTruthy()
    const row = within(table).getByRole('cell', { name: 'signSpec' }).closest('tr')!
    expect(row.textContent).toMatch(/Yapabilir/)
    expect(row.textContent).toMatch(/Gerekir/)
  })

  it('ajan bölümü: her kapsam etiketi ve açıklamasıyla; ajanın yapamadığı eylemler; proje notu', () => {
    render(<PermissionGuideTab />)
    expect(SCOPES.length).toBe(11)
    for (const s of SCOPES) expect(SCOPE_DESCRIPTION[s].length).toBeGreaterThan(10)
    expect(screen.getByText('Ajanın yapamadığı eylemler')).toBeTruthy()
    expect(screen.getByText(/Proje listesi: token tüm projelere/)).toBeTruthy()
  })

  it('QA F1/F2/F5: kapsam açıklamaları atlanan eylemleri söyler', () => {
    for (const a of ['sendMessage', 'addDocComment', 'answerDiagramPin', 'handleDiagramRequest']) expect(SCOPE_DESCRIPTION['write:comments']).toContain(a)
    expect(SCOPE_DESCRIPTION['write:specs']).toContain('addGate')
    expect(SCOPE_DESCRIPTION['write:questions']).toMatch(/gereksinim/)
    expect(SCOPE_DESCRIPTION['write:issues']).toMatch(/beklenti/)
    expect(SCOPE_DESCRIPTION['write:docs']).toMatch(/Penpot/)
  })

  it('read kapsamı salt okuma metni, iş özeti yazımı write:issues altında (spec 0029); terim "kapsam"', () => {
    expect(SCOPE_DESCRIPTION.read).toBe('Kayıtları ve aynı ajan kimliğinin iş özetini (readWorkSummary) okur. Kayıt yazmaz.')
    expect(SCOPE_DESCRIPTION['write:issues']).toMatch(/İş üstlenir, yeniler ve bırakır\. İş özeti yazar \(saveWorkSummary\)\.$/)
    const { container } = render(<PermissionGuideTab />)
    expect(container.textContent).not.toMatch(/yetki alanı/i)
  })

  it('MCP tablosu: araç adı, yazma sütunu, kapı notları', () => {
    render(<PermissionGuideTab />)
    const table = screen.getByRole('table', { name: /MCP araçları/ })
    expect(within(table).getByRole('cell', { name: 'close_finding' })).toBeTruthy()
    expect(within(table).getByRole('columnheader', { name: 'Yazma' })).toBeTruthy()
    expect(screen.getAllByText('Bu kapılardan biri yeterli.').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Kapı, araç girdisindeki kapıya göre seçilir.').length).toBeGreaterThan(0)
  })
})

import { test, expect } from '../support/fixtures.js'

// Yardım: /yardim açılır, kılavuzlar sıkı CSP altında (satır içi stil/script yok) çizilir, MCP kılavuzuna gidilir ve çapa derin bağlantısı çalışır.
test('Yardım: /yardim açılır, MCP kılavuzuna gidilir, derin bağlantı başlığa iner', async ({ ceo }) => {
  const problems: string[] = []
  ceo.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console: ${m.text()}`)
  })
  ceo.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))

  await ceo.goto('/yardim')
  await expect(ceo.getByRole('heading', { level: 1, name: 'Yardım' })).toBeVisible()
  // /yardim kılavuz kartlarını gösterir; kullanım kılavuzu karttan açılır.
  await ceo.getByRole('region', { name: 'Kılavuzlar' }).getByRole('link', { name: /Kullanım kılavuzu/ }).click()
  await expect(ceo).toHaveURL(/\/yardim\/kullanim$/)
  await expect(ceo.getByRole('heading', { level: 2, name: 'TabTab kullanım kılavuzu' })).toBeVisible()

  // İçindekilerden MCP kılavuzu.
  await ceo.getByRole('navigation', { name: 'Yardım içindekiler' }).getByRole('link', { name: 'MCP bağlantısı' }).click()
  await expect(ceo).toHaveURL(/\/yardim\/mcp-baglantisi$/)
  await expect(ceo.getByRole('heading', { level: 2, name: 'MCP bağlantısı' })).toBeVisible()
  // Gerçek token biçimi yok; yer tutucu (<ULID>) var.
  await expect(ceo.locator('.help-md')).not.toContainText(/tt_agent_[0-9A-Z]{26}_/)
  await expect(ceo.locator('.help-md')).toContainText('tt_agent_<ULID>_<43 karakter>')

  // Derin bağlantı.
  await ceo.goto('/yardim/mcp-baglantisi#token')
  await expect(ceo.getByRole('heading', { name: 'Token oluşturma' })).toBeFocused()

  // Yardımda arama.
  await ceo.getByRole('searchbox', { name: 'Yardımda ara' }).fill('headersHelper')
  const results = ceo.getByRole('region', { name: 'Arama sonuçları' })
  await expect(results).toBeVisible()
  await results.getByRole('link').first().click()
  await expect(ceo.getByRole('article')).toBeVisible()

  // Ayarlar > Ajanlar'dan MCP kılavuzuna bağlantı.
  await ceo.goto('/ayarlar?t=baglanma')
  await ceo.getByRole('link', { name: 'MCP bağlantı kılavuzu' }).click()
  await expect(ceo).toHaveURL(/\/yardim\/mcp-baglantisi#claude-mcp-add$/)

  expect(problems).toEqual([])
})

import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test, expect } from '../support/fixtures.js'
import { mcpClient } from '../support/mcp.js'
import { ROOT } from '../support/stack.js'

// KA-23: "Bağlanma" sekmesi §9.3'ün 6 adımının hepsini içerir (qa kontrol listesi); MCP SDK istemcisi `headersHelper`
// eşdeğeri başlıkla initialize + tools/list başarılı; düz token yok.
test('KA-23: Bağlanma sekmesi 6 madde ve MCP istemcisi bağlanır', async ({ ceo, api, origin }) => {
  await ceo.goto('/ayarlar?t=baglanma')
  const steps = [
    { n: 1, title: 'Token oluşturun', has: /Ayarlar > Ajanlar|passkey onayı/ },
    { n: 2, title: "TabTab ara CA'sını verin", has: /tabtab-ca\.crt|NODE_EXTRA_CA_CERTS/ },
    { n: 3, title: "Token'ı dosyaya yazın", has: /install -m 600|HIST_IGNORE_SPACE/ },
    { n: 4, title: 'MCP sunucusunu kaydedin', has: /headersHelper/ },
    { n: 5, title: 'Doğrulayın', has: /claude mcp list/ },
    { n: 6, title: 'İptal', has: /401/ },
  ]
  for (const s of steps) {
    const card = ceo.locator('section, article, div').filter({ has: ceo.getByRole('heading', { name: `${s.n}. ${s.title}`, exact: true }) }).last()
    await expect(ceo.getByRole('heading', { name: `${s.n}. ${s.title}`, exact: true }), `madde ${s.n}`).toBeVisible()
    await expect(card, `madde ${s.n} içeriği`).toContainText(s.has)
  }
  await expect(ceo.getByRole('heading', { name: /^[1-6]\. / })).toHaveCount(6)
  const page = await ceo.locator('body').innerText()
  expect(page).not.toMatch(/tt_agent_[A-Za-z0-9]/) // sayfada düz token yok
  await expect(ceo.getByText('--scope project').first()).toBeVisible() // yasak notu

  // MCP SDK: `headersHelper` çıktısı `{"Authorization":"Bearer <token>"}` ile initialize + tools/list.
  const agent = await api.agent(`connect-${Date.now() % 100000}`, ['read'])
  const c = await mcpClient(origin, agent.token)
  try {
    expect(c.getServerVersion()).toBeTruthy() // initialize tamam
    const tools = (await c.listTools()).tools.map((t) => t.name)
    expect(tools).toContain('list_projects')
    expect(tools.length).toBeGreaterThan(5)
  } finally {
    await c.close()
  }
})

test('KA-23: deploy/colima/README.md (+ KURULUM.md) §9.3 adımları, düz token yok', async () => {
  const readme = resolve(ROOT, 'deploy/colima/README.md')
  test.fixme(!existsSync(readme), 'deploy/colima/README.md yok (T-29 çıktısı)')
  // README yönlendirir; adımlar deploy/host/KURULUM.md'dedir.
  const kurulum = resolve(ROOT, 'deploy/host/KURULUM.md')
  const text = readFileSync(readme, 'utf8') + (existsSync(kurulum) ? readFileSync(kurulum, 'utf8') : '')
  expect(text).not.toMatch(/tt_agent_[A-Za-z0-9]{8,}/)
  for (const w of ['headersHelper', 'HIST_IGNORE_SPACE', 'NODE_EXTRA_CA_CERTS', 'claude mcp list']) expect(text, w).toContain(w)
})

import { readFileSync } from 'node:fs'
import { test, expect, waitForBudget } from '../support/fixtures.js'
import { callTool, mcpClient } from '../support/mcp.js'
import { projectCode } from '../support/seed.js'

// Topoloji diyagramı: deploy/compose.yaml metni içe aktarılır (caddy, sunucu, hacimler), tuval tam ekranı, gösterge,
// şablon ("TabTab topolojisi") ve ajanın MCP read_diagram ile tipli topoloji özelliklerini görmesi.
test.describe.configure({ timeout: 180_000 })

const COMPOSE = readFileSync(new URL('../../deploy/compose.yaml', import.meta.url), 'utf8')

test('Topoloji: compose içe aktar → caddy/tabtab/hacim görünür, gösterge, tam ekran; ajan tipli özellikleri okur', async ({ ceo, api, origin }) => {
  await waitForBudget(520)
  const code = projectCode('TP')
  const p = await api.project(code)

  await ceo.goto('/mimari')
  await ceo.getByRole('button', { name: /Yeni topoloji/ }).click()
  const form = ceo.getByRole('region', { name: 'Yeni topoloji' })
  await form.getByRole('combobox', { name: 'Proje' }).selectOption(p.id)
  await form.getByRole('textbox', { name: 'Compose YAML' }).fill(COMPOSE)
  await form.getByRole('button', { name: "Compose'tan içe aktar" }).click()

  const canvas = ceo.getByRole('group', { name: /Compose topolojisi: \d+ düğüm/ })
  await expect(canvas).toBeVisible()
  await expect(ceo.locator('.react-flow__node.tn-reverse_proxy')).toContainText('caddy')
  await expect(ceo.locator('.react-flow__node.tn-container', { hasText: 'tabtab' }).first()).toBeVisible()
  await expect(ceo.locator('.react-flow__node.tn-volume', { hasText: 'tabtab-data' })).toBeVisible()
  await expect(ceo.locator('.react-flow__node.tz-network_zone')).toContainText('tabtab-net')
  await expect(ceo.getByRole('region', { name: 'Gösterge' })).toContainText('Şifresiz bağlantı (kesik çizgi)')
  // Kenar stili: şifresiz kesik, şifreli düz.
  await expect(ceo.locator('.react-flow__edge.te-plain path.react-flow__edge-path').first()).toHaveCSS('stroke-dasharray', /\d/)

  // Palet + denetçi
  await expect(ceo.getByRole('group', { name: 'Topoloji paleti' })).toBeVisible()

  // Tam ekran (CSP altında): açılır, tuval boyutlanır, çıkılır.
  const panel = ceo.getByTestId('canvas-panel')
  await panel.getByRole('button', { name: 'Tam ekran' }).click()
  await expect(panel).not.toHaveAttribute('data-fullscreen', 'off')
  await expect(panel.getByRole('button', { name: 'Tam ekrandan çık' })).toBeVisible()
  await expect(ceo.locator('.react-flow__node.tn-reverse_proxy')).toBeVisible()
  await panel.getByRole('button', { name: 'Tam ekrandan çık' }).click()
  await expect(panel).toHaveAttribute('data-fullscreen', 'off')

  // Ajan: MCP read_diagram tipli topoloji özelliklerini döndürür.
  const list = (await api.call('GET', '/diagrams')).json.items as Array<{ id: string; title: string; projectId: string }>
  const g = list.find((d) => d.projectId === p.id)!
  const agent = await api.agent(`topo-${code.toLowerCase()}-${Date.now() % 100000}`, ['read', 'write:docs'])
  const c = await mcpClient(origin, agent.token)
  try {
    const read = await callTool(c, 'read_diagram', { idOrKey: g.id })
    expect(read.isError, read.text).toBe(false)
    const body = read.s.untrusted.body
    expect(body.kind).toBe('topology')
    const caddy = body.nodes.find((n: { label: string }) => n.label === 'caddy')
    expect(caddy.topo.type).toBe('reverse_proxy')
    expect(body.edges.some((e: { topo?: { protocol?: string; encrypted?: boolean } }) => e.topo?.protocol === 'HTTPS' && e.topo.encrypted === true)).toBe(true)
  } finally {
    await c.close()
  }
})

test('Topoloji: "TabTab topolojisi" şablonu', async ({ ceo, api }) => {
  await waitForBudget(520)
  const code = projectCode('TQ')
  const p = await api.project(code)
  await ceo.goto('/mimari')
  await ceo.getByRole('button', { name: /Yeni topoloji/ }).click()
  const form = ceo.getByRole('region', { name: 'Yeni topoloji' })
  await form.getByRole('combobox', { name: 'Proje' }).selectOption(p.id)
  await form.getByRole('combobox', { name: 'Topoloji şablonu' }).selectOption({ label: 'TabTab topolojisi' })
  await form.getByRole('button', { name: 'Şablondan oluştur' }).click()
  await expect(ceo.getByRole('group', { name: /TabTab topolojisi: \d+ düğüm/ })).toBeVisible()
  await expect(ceo.locator('.react-flow__node.tn-reverse_proxy')).toContainText('Caddy')
  await expect(ceo.locator('.react-flow__node.tn-agent', { hasText: 'Runner' })).toBeVisible()
  await expect(ceo.locator('.react-flow__node.tz-trust_boundary', { hasText: 'Colima VM' })).toBeVisible()
})

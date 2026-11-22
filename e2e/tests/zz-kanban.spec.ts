import type { Page } from '@playwright/test'
import { test, expect } from '../support/fixtures.js'
import { projectCode } from '../support/seed.js'
import { callTool, idem, mcpClient } from '../support/mcp.js'

// Kanban (İşler > Kanban): insan için salt okunur (taşıma/ekleme/WIP düzenleme yok), yan panel ve etkinlik akışı. Proje tek başına kapsamlanır (`?p=`), böylece sütunlar yalnız bu projenin işlerini taşır.

interface P { id: string; states: Array<{ slug: string; name: string }> }
const stateName = (p: P, slug: string) => p.states.find((s) => s.slug === slug)!.name

async function open(ceo: Page, p: P) {
  await ceo.goto(`/isler?v=kanban&p=${p.id}`)
  await expect(ceo.getByRole('region', { name: stateName(p, 'todo'), exact: true })).toBeVisible()
}

test('Kanban salt okunur: sürükleme, taşı menüsü, hızlı ekleme ve WIP düzenleme yok; kart tıklanınca yan panel açılır, Esc kapatır', async ({ ceo, api }) => {
  const p = (await api.project(projectCode('KD'))) as P
  const pid = (p as unknown as { id: string }).id
  const issue = (await api.ok(api.call('POST', '/issues', { body: { projectId: pid, title: 'Panoyu açan iş', status: 'todo' } }))).json
  await open(ceo, p)
  const todo = ceo.getByRole('region', { name: stateName(p, 'todo'), exact: true })
  const card = todo.getByRole('group', { name: /Panoyu açan iş/ })
  await expect(card).toBeVisible()
  await expect(ceo.getByRole('button', { name: /sütununa yeni iş|sütununa iş ekle|sütun menüsü|taşı$/ })).toHaveCount(0)
  // Klavyeyle taşıma denemesi durumu değiştirmez.
  await card.focus()
  await ceo.keyboard.press('Space')
  await ceo.keyboard.press('ArrowRight')
  await ceo.keyboard.press('Space')
  expect((await api.ok(api.call('GET', `/issues/${issue.id}`))).json.status).toBe('todo')
  await card.locator('.kb-card-title').click()
  await expect(ceo.getByRole('dialog', { name: issue.key })).toBeVisible()
  await expect(ceo.getByRole('dialog', { name: issue.key }).getByRole('textbox')).toHaveCount(0)
  await ceo.keyboard.press('Escape')
  await expect(ceo.getByRole('dialog', { name: issue.key })).toBeHidden()
})

test('Kanban: yan panelde birleşik etkinlik akışı ajanın MCP değişikliğini rozetle gösterir; kartta yorum sayısı sunucudan gelir', async ({ ceo, api, origin }) => {
  const code = projectCode('KE')
  const p = (await api.project(code)) as P
  const pid = (p as unknown as { id: string }).id
  const issue = (await api.ok(api.call('POST', '/issues', { body: { projectId: pid, title: 'Akış kartı' } }))).json
  const agent = await api.agent(`ke-agent-${code.toLowerCase()}-${Date.now() % 100000}`, ['read', 'write:issues', 'write:comments'])
  const c = await mcpClient(origin, agent.token)
  try {
    const moved = await callTool(c, 'move_issue', { id: issue.id, ifRowVersion: issue.rowVersion, status: 'todo', idempotencyKey: idem() })
    expect(moved.isError, moved.text).toBe(false)
  } finally {
    await c.close()
  }
  await api.ok(api.call('POST', `/issues/${issue.id}/comments`, { body: { text: 'Birinci yorum' } }))
  await api.ok(api.call('POST', `/issues/${issue.id}/comments`, { body: { text: 'İkinci yorum' } }))

  // sunucu ucu: kim + kanal + alan farkı
  const feed = (await api.ok(api.call('GET', `/issues/${issue.id}/activity`))).json
  expect(feed.total).toBe(4)
  const change = (feed.items as Array<{ kind: string; via: string; actor: { id: string; kind: string }; changes: Array<{ field: string; from: string; to: string }> }>).find((i) => i.kind === 'changed')!
  expect(change).toMatchObject({ via: 'mcp', actor: { kind: 'agent', id: agent.id } })
  expect(change.changes).toEqual(expect.arrayContaining([{ field: 'status', from: 'backlog', to: 'todo' }]))
  const row = ((await api.ok(api.call('GET', `/issues?project=${pid}`))).json.items as Array<{ id: string; commentCount: number }>).find((i) => i.id === issue.id)!
  expect(row.commentCount).toBe(2)

  await open(ceo, p)
  const card = ceo.getByRole('region', { name: stateName(p, 'todo'), exact: true }).getByRole('group', { name: /Akış kartı/ })
  await expect(card.locator('.kb-cm')).toHaveText('2')
  await card.locator('.kb-card-title').click()
  const dlg = ceo.getByRole('dialog', { name: issue.key })
  await expect(dlg).toBeVisible()
  await expect(dlg.getByTestId('activity-via')).toHaveText('MCP üzerinden')
  await expect(dlg.getByText(agent.id).first()).toBeVisible()
  await expect(dlg.getByText('İkinci yorum')).toBeVisible()
  await ceo.keyboard.press('Escape')
})

test('İşler: son seçilen görünüm sunucuda tutulur; tarayıcı deposu silinse de geri gelir', async ({ ceo, api }) => {
  await ceo.goto('/isler')
  await ceo.getByRole('radio', { name: 'Tablo' }).check({ force: true })
  await expect.poll(async () => (await api.ok(api.call('GET', '/ui-prefs'))).json.issues_view).toBe('table')
  await ceo.evaluate(() => localStorage.clear())
  await ceo.goto('/isler')
  await expect(ceo.getByRole('radio', { name: 'Tablo' })).toBeChecked()
  // sonraki testler için eski haline
  await api.ok(api.call('PUT', '/ui-prefs/issues_view', { body: { value: 'list' } }))
})

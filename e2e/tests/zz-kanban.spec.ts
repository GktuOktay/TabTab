import type { Page } from '@playwright/test'
import { test, expect } from '../support/fixtures.js'
import { projectCode } from '../support/seed.js'
import { callTool, idem, mcpClient } from '../support/mcp.js'

// Kanban (İşler > Kanban): fareyle ve klavyeyle sütun değiştirme (yeniden yüklemede kalıcı), sütun içi sıralama (sort_key),
// hızlı ekleme ve yan panel. Proje tek başına kapsamlanır (`?p=`), böylece sütunlar yalnız bu projenin işlerini taşır.

interface P { id: string; states: Array<{ slug: string; name: string }> }
const stateName = (p: P, slug: string) => p.states.find((s) => s.slug === slug)!.name

async function open(ceo: Page, p: P) {
  await ceo.goto(`/isler?v=kanban&p=${p.id}`)
  await expect(ceo.getByRole('region', { name: stateName(p, 'todo'), exact: true })).toBeVisible()
}

async function dragTo(ceo: Page, from: ReturnType<Page['locator']>, to: ReturnType<Page['locator']>, below = false) {
  const a = (await from.boundingBox())!
  const b = (await to.boundingBox())!
  await ceo.mouse.move(a.x + a.width / 2, a.y + 14)
  await ceo.mouse.down()
  await ceo.mouse.move(a.x + a.width / 2 + 12, a.y + 24, { steps: 4 })
  await ceo.mouse.move(b.x + b.width / 2, below ? b.y + b.height - 6 : b.y + (b.height > 120 ? 70 : b.height / 2), { steps: 12 })
  await ceo.mouse.up()
}

test('Kanban: kart fareyle başka sütuna sürüklenir ve yeniden yüklemede kalır', async ({ ceo, api }) => {
  const p = (await api.project(projectCode('KA'))) as P
  const issue = (await api.ok(api.call('POST', '/issues', { body: { projectId: (p as unknown as { id: string }).id, title: 'Sürüklenen kart' } }))).json
  await open(ceo, p)
  const card = ceo.getByRole('region', { name: stateName(p, 'backlog'), exact: true }).getByRole('group', { name: /Sürüklenen kart/ })
  await expect(card).toBeVisible()
  await dragTo(ceo, card, ceo.getByRole('region', { name: stateName(p, 'todo'), exact: true }).locator('.kb-cards'))
  await expect(ceo.getByRole('region', { name: stateName(p, 'todo'), exact: true }).getByRole('group', { name: /Sürüklenen kart/ })).toBeVisible()
  await expect.poll(async () => (await api.ok(api.call('GET', `/issues/${issue.id}`))).json.status).toBe('todo')
  await ceo.reload()
  await expect(ceo.getByRole('region', { name: stateName(p, 'todo'), exact: true }).getByRole('group', { name: /Sürüklenen kart/ })).toBeVisible()
})

test('Kanban: klavyeyle taşıma (Boşluk, ok, Boşluk) kalıcıdır; duyuru okunur', async ({ ceo, api }) => {
  const p = (await api.project(projectCode('KB'))) as P
  const issue = (await api.ok(api.call('POST', '/issues', { body: { projectId: (p as unknown as { id: string }).id, title: 'Klavye kartı' } }))).json
  await open(ceo, p)
  const card = ceo.locator(`[data-kb-card="${issue.id}"]`)
  await card.focus()
  await ceo.keyboard.press('Space')
  await expect(ceo.getByTestId('kb-live')).toContainText('kaldırıldı')
  // Sütun sırası durum konumlarındandır (arada başka durumlar olabilir): hedef sütuna gelene dek sağa git.
  for (let i = 0; i < 8; i++) {
    await ceo.keyboard.press('ArrowRight')
    if ((await ceo.getByTestId('kb-live').textContent())?.includes(`${stateName(p, 'todo')} sütunu`)) break
  }
  await expect(ceo.getByTestId('kb-live')).toContainText(`${stateName(p, 'todo')} sütunu`)
  await ceo.keyboard.press('Space')
  await expect.poll(async () => (await api.ok(api.call('GET', `/issues/${issue.id}`))).json.status).toBe('todo')
  await ceo.reload()
  await expect(ceo.getByRole('region', { name: stateName(p, 'todo'), exact: true }).getByRole('group', { name: /Klavye kartı/ })).toBeVisible()
})

test('Kanban: sütun içi sıralama sort_key ile kalıcıdır', async ({ ceo, api }) => {
  const p = (await api.project(projectCode('KC'))) as P
  const pid = (p as unknown as { id: string }).id
  const a = (await api.ok(api.call('POST', '/issues', { body: { projectId: pid, title: 'Birinci kart' } }))).json
  const b = (await api.ok(api.call('POST', '/issues', { body: { projectId: pid, title: 'İkinci kart' } }))).json
  await open(ceo, p)
  // klavye: ikinciyi bir yukarı al
  const second = ceo.locator(`[data-kb-card="${b.id}"]`)
  await second.focus()
  await ceo.keyboard.press('Space')
  await ceo.keyboard.press('ArrowUp')
  await ceo.keyboard.press('Space')
  await expect
    .poll(async () => ((await api.ok(api.call('GET', `/issues?project=${pid}&f.status=backlog&sort=manual:asc`))).json.items as Array<{ id: string }>).map((i) => i.id))
    .toEqual([b.id, a.id])
  await ceo.reload()
  await expect(ceo.getByRole('region', { name: stateName(p, 'backlog'), exact: true }).locator('.kb-card-title')).toHaveText(['İkinci kart', 'Birinci kart'])
})

test('Kanban: sütundan hızlı ekleme o durumda iş açar; kart tıklanınca yan panel açılır, Esc kapatır', async ({ ceo, api }) => {
  const p = (await api.project(projectCode('KD'))) as P
  const pid = (p as unknown as { id: string }).id
  // Boş projede pano yerine "İş bulunamadı" boş durumu çıkar: panonun açılması için bir iş gerekir.
  await api.ok(api.call('POST', '/issues', { body: { projectId: pid, title: 'Panoyu açan iş' } }))
  await open(ceo, p)
  const todo = ceo.getByRole('region', { name: stateName(p, 'todo'), exact: true })
  await todo.getByRole('button', { name: /sütununa yeni iş/ }).click()
  await todo.getByLabel('Yeni iş başlığı').fill('Hızlı eklenen')
  await ceo.keyboard.press('Enter')
  await expect(todo.getByRole('group', { name: /Hızlı eklenen/ })).toBeVisible()
  const list = (await api.ok(api.call('GET', `/issues?project=${pid}`))).json.items as Array<{ title: string; status: string; key: string }>
  const made = list.find((i) => i.title === 'Hızlı eklenen')!
  expect(made.status).toBe('todo')
  await todo.getByRole('group', { name: /Hızlı eklenen/ }).locator('.kb-card-title').click()
  await expect(ceo.getByRole('dialog', { name: made.key })).toBeVisible()
  await ceo.keyboard.press('Escape')
  await expect(ceo.getByRole('dialog', { name: made.key })).toBeHidden()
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

test('Kanban: WIP sınırı sütun menüsünden sunucuya yazılır, aşılınca uyarı verir ve yeniden yüklemede kalır', async ({ ceo, api }) => {
  const p = (await api.project(projectCode('KW'))) as P
  const pid = (p as unknown as { id: string }).id
  const todo = p.states.find((s) => s.slug === 'todo') as unknown as { id: string }
  for (const t of ['Bir', 'İki']) await api.ok(api.call('POST', '/issues', { body: { projectId: pid, title: `WIP ${t}`, status: 'todo' } }))
  await open(ceo, p)
  const col = ceo.getByRole('region', { name: stateName(p, 'todo'), exact: true })
  await col.getByRole('button', { name: /sütun menüsü/ }).click()
  await ceo.getByRole('menuitem', { name: 'WIP sınırı belirle' }).click()
  await col.getByLabel('WIP sınırı').fill('1')
  await col.getByRole('button', { name: 'Kaydet' }).click()
  await expect(col.getByRole('status')).toContainText('WIP sınırı aşıldı')
  const states = (await api.ok(api.call('GET', `/projects/${pid}/states`))).json as Array<{ id: string; wipLimit: number | null }>
  expect(states.find((s) => s.id === todo.id)!.wipLimit).toBe(1)
  await ceo.reload()
  await expect(ceo.getByRole('region', { name: stateName(p, 'todo'), exact: true }).getByRole('status')).toContainText('WIP sınırı aşıldı')
  expect(await ceo.evaluate(() => localStorage.getItem('tabtab-kanban') ?? '')).not.toContain('wip')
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

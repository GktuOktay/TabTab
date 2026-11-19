import type { Page } from '@playwright/test'
import { test, expect } from '../support/fixtures.js'
import { projectCode } from '../support/seed.js'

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
  await ceo.keyboard.press('ArrowRight')
  await expect(ceo.getByTestId('kb-live')).toContainText(stateName(p, 'todo'))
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
  const titles = await ceo.getByRole('region', { name: stateName(p, 'backlog'), exact: true }).locator('.kb-card-title').allTextContents()
  expect(titles).toEqual(['İkinci kart', 'Birinci kart'])
})

test('Kanban: sütundan hızlı ekleme o durumda iş açar; kart tıklanınca yan panel açılır, Esc kapatır', async ({ ceo, api }) => {
  const p = (await api.project(projectCode('KD'))) as P
  const pid = (p as unknown as { id: string }).id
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

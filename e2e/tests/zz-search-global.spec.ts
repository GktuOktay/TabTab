import { test, expect, waitForBudget } from '../support/fixtures.js'
import { projectCode } from '../support/seed.js'

// Dosya adı zz-: en sona kalır (CEO kovası 600/dk). Genel arama (/ara): sohbet mesajı CEO'da bulunur, müşteri görünümünde hiç görünmez;
// süzgeçler, Türkçe vurgu (özgün yazım), klavye gezintisi, 375px'te taşma yok, koyu tema.
test.describe.configure({ timeout: 180_000 })

type Hit = { type: string; id: string; key: string; snippet: string; parentId: string | null }
type Result = { items: Hit[]; total: number; counts: Record<string, number> }

test('Arama: sohbet mesajı CEO için bulunur, müşteri görünümünde görünmez; süzgeçler ve klavye', async ({ ceo, api }) => {
  await waitForBudget(520)
  const code = projectCode('GS')
  const p = await api.project(code, `Arama projesi ${code}`)
  await api.setVisibility('projects', p.id, 'customer')
  const WORD = `kuyrukzz${code.toLowerCase()}`
  const doc = (await api.ok(api.call('POST', '/documents', { body: { projectId: p.id, title: `Açık plan ${WORD}`, body: 'Kullanıcı rehberi', visibility: 'customer' } }))).json
  await api.ok(api.call('POST', '/issues', { body: { projectId: p.id, title: `Kullanıcı girişi ${WORD}` } }))
  const channels = (await api.ok(api.call('GET', '/chat/channels'))).json.items as Array<{ id: string; kind: string; projectId: string | null }>
  const channel = channels.find((c) => c.kind === 'project' && c.projectId === p.id)!
  await api.ok(api.call('POST', `/chat/channels/${channel.id}/messages`, { body: { text: `Toplantıda ${WORD} konuşuldu, kullanıcı geri bildirimi var` } }))

  const search = async (extra = '') => (await api.ok(api.call('GET', `/search?q=${WORD}${extra}`))).json as Result
  const all = await search()
  expect(all.items.map((i) => i.type).sort()).toEqual(['chat', 'document', 'issue'])
  expect(all.counts).toMatchObject({ chat: 1, document: 1, issue: 1 })
  const msg = all.items.find((i) => i.type === 'chat')!
  expect(msg.parentId).toBe(channel.id)
  expect(msg.snippet).toContain(`[[${WORD}]]`)
  // süzgeçler: tür, durum (iş backlog), tarih
  expect((await search('&type=chat')).items.map((i) => i.type)).toEqual(['chat'])
  expect((await search('&status=draft')).items.map((i) => i.type)).toEqual(['document'])
  expect((await search('&from=2999-01-01')).total).toBe(0)

  // Arayüz: gruplar, vurgu, sohbet sonucu kanala götürür (↑↓ + Enter).
  await ceo.goto(`/ara?q=${WORD}`)
  const list = ceo.getByRole('listbox', { name: 'Arama sonuçları' })
  await expect(list).toBeVisible()
  await expect(list.getByRole('region', { name: /Sohbet mesajları, 1 sonuç/ })).toBeVisible()
  await expect(list.locator('mark.sr-mark').first()).toBeVisible()
  await ceo.getByRole('button', { name: /^Belgeler/ }).click()
  await expect(ceo).toHaveURL(/type=document/)
  await expect(list.getByRole('option')).toHaveCount(1)
  await ceo.getByRole('button', { name: /^Tümü/ }).click()
  const input = ceo.getByRole('combobox', { name: 'Aranacak metin' })
  await input.focus()
  await expect(list.getByRole('option')).toHaveCount(3) // "Tümü" süzgeci uygulanana dek bekle (yarışı önler)
  const n = await list.getByRole('option').count()
  const order = await list.getByRole('option').evaluateAll((els) => els.map((e) => e.id))
  const target = order.findIndex((id) => id.startsWith('sr-chat-'))
  for (let i = 0; i <= target; i++) await input.press('ArrowDown')
  expect(n).toBe(3)
  await input.press('Enter')
  await expect(ceo).toHaveURL(new RegExp(`/sohbet\\?c=${channel.id}`))

  // Müşteri görünümü: sohbet hiç yok (API ve sayfa).
  await ceo.goto('/')
  await ceo.waitForLoadState('networkidle')
  await ceo.getByRole('switch', { name: 'Müşteri görünümü' }).click()
  try {
    await expect.poll(async () => (await api.call('GET', '/me')).json.customerView).toBe(true)
    const cv = await search()
    expect(cv.items.map((i) => i.id)).toEqual([doc.id])
    expect(cv.counts.chat).toBe(0)
    expect(JSON.stringify(cv)).not.toMatch(/Toplantıda|geri bildirimi/)
    await ceo.goto(`/ara?q=${WORD}`)
    await expect(ceo.getByRole('listbox', { name: 'Arama sonuçları' })).toBeVisible()
    await expect(ceo.getByText(/Toplantıda/)).toHaveCount(0)
    await expect(ceo.getByRole('button', { name: /^Sohbet mesajları/ })).toHaveCount(0)
  } finally {
    await api.call('PUT', '/me/customer-view', { body: { on: false } })
  }
})

test('Arama: Türkçe vurgu özgün yazımla, 375px yatay taşma yok, koyu temada okunur', async ({ ceo, api }) => {
  await waitForBudget(520)
  const code = projectCode('GT')
  const p = await api.project(code, `Türkçe ${code}`)
  const W = `zzuygulama${code.toLowerCase()}`
  await api.ok(api.call('POST', '/issues', { body: { projectId: p.id, title: `İstanbul ofisi ${W}`, body: `Yeni kullanıcı kayıt ekranı ${W}` } }))

  for (const q of [`kullanici ${W}`, `ISTANBUL ${W}`]) {
    await ceo.goto(`/ara?q=${encodeURIComponent(q)}`)
    await expect(ceo.getByRole('listbox', { name: 'Arama sonuçları' })).toBeVisible()
  }
  await ceo.goto(`/ara?q=${encodeURIComponent(`kullanici ${W}`)}`)
  await expect(ceo.locator('mark.sr-mark', { hasText: 'kullanıcı' })).toBeVisible() // özgün ı korunur
  await ceo.goto(`/ara?q=${encodeURIComponent(`istanbul ${W}`)}`)
  await expect(ceo.locator('mark.sr-mark', { hasText: 'İstanbul' })).toBeVisible()

  await ceo.setViewportSize({ width: 375, height: 812 })
  await ceo.goto(`/ara?q=${encodeURIComponent(W)}`)
  await expect(ceo.getByRole('listbox', { name: 'Arama sonuçları' })).toBeVisible()
  const over = await ceo.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(over).toBeLessThanOrEqual(0)

  await ceo.emulateMedia({ colorScheme: 'dark' })
  await expect(ceo.locator('mark.sr-mark').first()).toBeVisible()
  const bg = await ceo.locator('.sr-hit').first().evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(bg).not.toBe('rgb(255, 255, 255)')
})

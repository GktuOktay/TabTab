import { test, expect } from '../support/fixtures.js'
import { callTool, idem, mcpClient } from '../support/mcp.js'
import { projectCode } from '../support/seed.js'

// WP-7: sohbet kartları. Ajan MCP ile sohbete soru kartı bırakır → CEO kartta satır içi cevaplar → ajan okur.
test('WP-7: ajan sohbete soru kartı bırakır, CEO kartta cevaplar, ajan get_answers_since ile okur', async ({ ceo, api, origin }) => {
  const code = projectCode('CQ')
  const p = await api.project(code)
  const agent = await api.agent(`cq-ask-${code.toLowerCase()}-${Date.now() % 100000}`, ['read', 'write:questions', 'write:comments'])
  const c = await mcpClient(origin, agent.token)
  try {
    const chans = await callTool(c, 'list_channels')
    const ch = (chans.s.items as Array<{ id: string; projectId: string | null }>).find((x) => x.projectId === p.id)!
    expect(ch).toBeTruthy()

    await ceo.goto('/sohbet')
    const nav = ceo.getByRole('navigation', { name: 'Kanallar' })
    await nav.getByRole('button', { name: new RegExp(p.title) }).click()
    await expect(ceo.getByRole('log', { name: 'Mesajlar' })).toBeVisible()

    // Ajan soru açar ve kanala kart olarak bırakır; sayfa yenilenmeden kart görünür (SSE message olayı).
    const q = await callTool(c, 'ask_question', { projectId: p.id, channelId: ch.id, title: `Hangi renk ${code}?`, options: [{ label: 'Mavi' }, { label: 'Kırmızı' }], idempotencyKey: idem() })
    expect(q.isError, q.text).toBe(false)
    const card = ceo.getByRole('region', { name: `Soru ${q.s.key}` })
    await expect(card).toBeVisible({ timeout: 4000 })

    // CEO kartın içinde cevaplar (soru ekranına gitmeden).
    await card.getByRole('radio', { name: /Kırmızı/ }).check()
    await card.getByLabel(`${q.s.key} yorumu`).fill('Kırmızı olsun')
    await card.getByRole('button', { name: 'Cevapla' }).click()
    await expect(card.getByText('Cevaplandı')).toBeVisible()

    // Ajan cevabı okur (yorum untrusted altında).
    const ans = await callTool(c, 'get_answers_since', { since: 0 })
    const mine = (ans.s.items as Array<{ questionId: string; untrusted: { comment: string } }>).filter((i) => i.questionId === q.s.id)
    expect(mine).toHaveLength(1)
    expect(mine[0]!.untrusted.comment).toBe('Kırmızı olsun')
    await callTool(c, 'ack_answers', { upTo: ans.s.cursor })
  } finally {
    await c.close()
  }
})

test('WP-7: genel kanal, bağlantı önizleme, mesajdan beklenen ve dosya eki', async ({ ceo, api }) => {
  const code = projectCode('CG')
  const p = await api.project(code)
  const issue = (await api.ok(api.call('POST', '/issues', { body: { projectId: p.id, title: `Önizleme işi ${code}` } }))).json

  await ceo.goto('/sohbet')
  const nav = ceo.getByRole('navigation', { name: 'Kanallar' })
  const log = ceo.getByRole('log', { name: 'Mesajlar' })

  // Genel (projesiz) kanal: listede, yazılabilir.
  await nav.getByRole('button', { name: /^Genel/ }).click()
  const box = ceo.getByRole('textbox', { name: 'Mesaj' })
  await box.fill(`Herkese duyuru ${code}`)
  await box.press('Enter')
  await expect(log.getByText(`Herkese duyuru ${code}`)).toBeVisible()

  // Proje kanalı: anahtar yazınca iç bağlantı önizlemesi (başlık sunucudan), mesajdan beklenen.
  await nav.getByRole('button', { name: new RegExp(p.title) }).click()
  await box.fill(`Şuna bakın #${issue.key} lütfen`)
  await box.press('Enter')
  await expect(log.getByRole('link', { name: new RegExp(`${issue.key}: Önizleme işi`) })).toBeVisible()
  const article = log.locator('article', { hasText: `Şuna bakın #${issue.key}` })
  await article.getByRole('button', { name: 'Mesaj eylemleri' }).click()
  await ceo.getByRole('menuitem', { name: 'Beklenen ekle' }).click()
  await ceo.getByRole('dialog').getByRole('button', { name: 'Beklenen ekle' }).click()
  await expect(article.getByRole('link', { name: new RegExp(`${code}-B\\d+`) })).toBeVisible()
  const exp = (await api.ok(api.call('GET', `/expectations?project=${p.id}`))).json.items as Array<{ title: string; key: string }>
  expect(exp.some((e) => e.title.includes('Şuna bakın'))).toBe(true)

  // Dosya eki: B3 dosya deposuna yüklenir, mesajda görünür; tür denetimi sunucuda.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==', 'base64')
  await ceo.getByLabel('Dosya seç').setInputFiles({ name: 'ekran.png', mimeType: 'image/png', buffer: png })
  await expect(ceo.getByRole('button', { name: 'Eki kaldır: ekran.png' })).toBeVisible()
  await ceo.getByRole('button', { name: /Gönder/ }).click()
  await expect(log.getByRole('img', { name: 'ekran.png' })).toBeVisible()
})

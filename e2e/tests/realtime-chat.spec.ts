import { test, expect } from '../support/fixtures.js'
import { callTool, idem, mcpClient } from '../support/mcp.js'
import { projectCode } from '../support/seed.js'

// KA-44 (spec-0002): çıkış ölçütü. Ajan MCP ile soru açar → açık CEO sayfasında rozet YENİLEMEDEN (SSE) ≤ 2 sn'de artar →
// CEO cevaplar → ajan `get_answers_since` ile okur. Ayrıca sohbet: CEO yazar → ajan `read_messages`; ajan `post_message` → sayfada yenilemesiz görünür.
test('KA-44: MCP soru → rozet SSE ile ≤ 2 sn → CEO cevabı → ajan okur', async ({ ceo, api, origin }) => {
  const code = projectCode('RT')
  const p = await api.project(code)
  const asker = await api.agent(`rt-asker-${code.toLowerCase()}-${Date.now() % 100000}`, ['read', 'write:questions', 'write:comments'])
  const c = await mcpClient(origin, asker.token)
  try {
    await ceo.goto('/')
    const before = (await api.call('GET', '/counters')).json.questions as number
    // Açık sayfa: SSE bağlı olmalı (olay gelmeden önce bağlantı kurulmuş olsun).
    await expect.poll(async () => ceo.evaluate(() => performance.getEntriesByType('resource').some((e) => e.name.includes('/api/v1/events'))), { timeout: 5000 }).toBe(true)
    const badge = (n: number) => ceo.getByRole('button', { name: `Sorular, ${n} açık` })
    if (before > 0) await expect(badge(before)).toBeVisible()

    const title = `Gerçek zamanlı soru ${code}`
    const t0 = Date.now()
    const q = await callTool(c, 'ask_question', { projectId: p.id, title, body: 'Rozet olay ile artmalı', options: [{ label: 'Evet' }, { label: 'Hayır' }], recommendation: 'Evet', source: 'e2e', idempotencyKey: idem() })
    expect(q.isError, q.text).toBe(false)
    await expect(badge(before + 1)).toBeVisible({ timeout: 2000 }) // yenileme yok, yoklama yok
    expect(Date.now() - t0).toBeLessThan(2500)

    // CEO cevaplar (arayüz), ajan okur.
    await ceo.goto(`/sorular/${q.s.id}`)
    await ceo.getByRole('radio', { name: /Evet/ }).check()
    await ceo.getByLabel('Yorum (isteğe bağlı)').fill('Evet, devam')
    await ceo.getByRole('button', { name: 'Cevapla' }).click()
    await expect(ceo.getByText(/Cevaplandı/).first()).toBeVisible()
    const ans = await callTool(c, 'get_answers_since', { since: 0 })
    const mine = (ans.s.items as Array<{ questionId: string; untrusted: { comment: string } }>).filter((i) => i.questionId === q.s.id)
    expect(mine).toHaveLength(1)
    expect(mine[0]!.untrusted.comment).toBe('Evet, devam')
    await callTool(c, 'ack_answers', { upTo: ans.s.cursor })
  } finally {
    await c.close()
  }
})

test('KA-44: sohbet CEO ↔ ajan, sayfa yenilenmeden', async ({ ceo, api, origin }) => {
  const code = projectCode('RC')
  const p = await api.project(code)
  const agent = await api.agent(`rt-chat-${code.toLowerCase()}-${Date.now() % 100000}`, ['read', 'write:comments'])
  const c = await mcpClient(origin, agent.token)
  try {
    await ceo.goto('/sohbet')
    const nav = ceo.getByRole('navigation', { name: 'Kanallar' })
    await nav.getByRole('button', { name: new RegExp(p.title) }).click()
    const log = ceo.getByRole('log', { name: 'Mesajlar' })

    // Ajan yazar → sayfada yenilemesiz görünür (SSE message olayı).
    const hello = `Rapor hazır ${code} <b>x</b>`
    const posted = await callTool(c, 'post_message', { projectId: p.id, text: hello, idempotencyKey: idem() })
    expect(posted.isError, posted.text).toBe(false)
    await expect(log.getByText(new RegExp(`Rapor hazır ${code}`))).toBeVisible({ timeout: 2500 })
    await expect(log.getByText('<b>x</b>', { exact: false })).toBeVisible() // etiket olarak değil düz metin olarak
    expect(await log.locator('.msg-text b').count()).toBe(0)

    // CEO yazar → ajan read_messages ile okur (metin untrusted altında), ack sonrası boş.
    const box = ceo.getByLabel('Mesaj')
    await box.fill(`Teşekkürler ${code}`)
    await box.press('Enter')
    await expect(log.getByText(`Teşekkürler ${code}`)).toBeVisible()
    const read = await callTool(c, 'read_messages', { projectId: p.id, since: 0 })
    const texts = (read.s.items as Array<{ untrusted: { text: string } }>).map((i) => i.untrusted.text)
    expect(texts).toContain(`Teşekkürler ${code}`)
    await callTool(c, 'ack_messages', { projectId: p.id, upTo: read.s.cursor })
    expect((await callTool(c, 'read_messages', { projectId: p.id })).s.items).toEqual([])
  } finally {
    await c.close()
  }
})

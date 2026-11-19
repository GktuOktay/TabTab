import { test, expect } from '../support/fixtures.js'
import { callTool, idem, mcpClient } from '../support/mcp.js'
import { projectCode } from '../support/seed.js'

// Kayıt sohbeti (sağ alttaki sohbet kutuları): iş sayfasında "Claude'la konuş" → kutu açılır → CEO yazar → ajan MCP ile okur ve yanıtlar →
// balon yenilemesiz görünür. 3+ kutu → çipler; dar ekranda tek tam ekran sayfa.
test('kayıt sohbeti: iş sayfasında kutu aç → CEO yazar → ajan MCP ile okuyup yanıtlar → balon canlı görünür', async ({ ceo, api, origin }) => {
  const code = projectCode('RK')
  const p = await api.project(code)
  const agent = await api.agent(`rk-${code.toLowerCase()}-${Date.now() % 100000}`, ['read', 'write:comments', 'write:issues'])
  const issue = (await api.ok(api.call('POST', '/issues', { body: { projectId: p.id, title: `Koyu tema ${code}` } }))).json as { id: string; key: string }
  const c = await mcpClient(origin, agent.token)
  try {
    await ceo.setViewportSize({ width: 1440, height: 900 })
    await ceo.goto(`/isler/${issue.id}`)
    const sse = ceo.waitForResponse((r) => r.url().includes('/api/v1/events') && r.status() === 200)
    await sse
    await ceo.getByRole('button', { name: "Claude'la konuş: İş" }).click()
    const box = ceo.getByRole('dialog', { name: `${issue.key} sohbeti` })
    await expect(box).toBeVisible()
    await expect(box.getByRole('link', { name: issue.key })).toBeVisible()
    await expect(box.getByText(`Koyu tema ${code}`)).toBeVisible()

    const ta = box.getByRole('textbox', { name: `${issue.key} sohbeti: mesaj yaz` })
    await expect(ta).toBeFocused()
    await ta.fill(`Kontrastı kontrol eder misin? ${code}`)
    await ta.press('Shift+Enter')
    await ta.type('ikinci satır')
    await ta.press('Enter')
    const mine = box.locator('.cd-m.mine', { hasText: `Kontrastı kontrol eder misin? ${code}` })
    await expect(mine).toBeVisible()

    // Ajan: list_channels kayıt anahtarını verir; read_messages CEO mesajını (untrusted altında) okur; post_message yanıtlar.
    const ch = await callTool(c, 'list_channels', {})
    const rec = (ch.s.items as Array<{ id: string; kind: string; record: { key: string } | null }>).find((x) => x.kind === 'record' && x.record?.key === issue.key)
    expect(rec, ch.text).toBeTruthy()
    const read = await callTool(c, 'read_messages', { channelId: rec!.id, since: 0 })
    expect(read.isError, read.text).toBe(false)
    expect((read.s.items as Array<{ untrusted: { text: string } }>).map((i) => i.untrusted.text).join('\n')).toContain(`Kontrastı kontrol eder misin? ${code}`)
    const reply = `Baktım, kontrast yeterli ${code}`
    expect((await callTool(c, 'post_message', { channelId: rec!.id, text: reply, idempotencyKey: idem() })).isError).toBe(false)
    const theirs = box.locator('.cd-m:not(.mine)', { hasText: reply })
    await expect(theirs).toBeVisible({ timeout: 3000 }) // yenileme yok: SSE

    // Esc küçültür; başlatıcıda okunmamış rozeti ve liste; sayfadaki Sohbet bölümü aynı akışı gösterir.
    await ta.press('Escape')
    await expect(box).toBeHidden()
    await expect(ceo.getByRole('button', { name: new RegExp(`Sohbeti aç: ${issue.key}`) })).toBeVisible()
    await expect(ceo.getByTestId('record-chat-section').getByText(reply)).toBeVisible()

    // /sohbet: "Kayıt sohbetleri" grubu
    await ceo.goto('/sohbet')
    await expect(ceo.getByRole('group', { name: 'Kayıt sohbetleri' }).getByText(new RegExp(issue.key))).toBeVisible()
  } finally {
    await c.close()
  }
})

test('kayıt sohbeti: 4 kutu → 3 kutu + 1 çip; dar ekranda tek tam ekran sayfa', async ({ ceo, api }) => {
  const code = projectCode('RM')
  const p = await api.project(code)
  const issues: Array<{ id: string; key: string }> = []
  for (let i = 0; i < 4; i++) issues.push((await api.ok(api.call('POST', '/issues', { body: { projectId: p.id, title: `Kutu ${i} ${code}` } }))).json as { id: string; key: string })
  await ceo.setViewportSize({ width: 1500, height: 900 })
  for (const it of issues) {
    await ceo.goto(`/isler/${it.id}`)
    await ceo.getByRole('button', { name: "Claude'la konuş: İş" }).click()
    await expect(ceo.getByRole('dialog', { name: `${it.key} sohbeti` })).toBeVisible()
  }
  // gezinmeden sonra da (localStorage) 3 kutu görünür, en eskisi çip
  await ceo.goto('/')
  await expect(ceo.getByTestId('chat-box')).toHaveCount(3)
  await expect(ceo.getByRole('button', { name: new RegExp(`Sohbeti aç: ${issues[0]!.key}`) })).toBeVisible()
  // üst üste binme yok: kutular birbirinin yatay aralığına girmez
  const rects = await ceo.getByTestId('chat-box').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ l: r.left, r: r.right })))
  for (let i = 1; i < rects.length; i++) expect(rects[i]!.l).toBeGreaterThanOrEqual(rects[i - 1]!.r)

  await ceo.setViewportSize({ width: 600, height: 900 })
  await expect(ceo.getByTestId('chat-box')).toHaveCount(1)
  const sheet = ceo.getByTestId('chat-box')
  await expect(sheet).toHaveAttribute('aria-modal', 'true')
  const bb = await sheet.boundingBox()
  expect(bb!.width).toBeGreaterThanOrEqual(595)
  await ceo.setViewportSize({ width: 1280, height: 800 })
})

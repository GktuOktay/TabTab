import { test, expect } from '../support/fixtures.js'
import { callTool, idem, mcpClient } from '../support/mcp.js'
import { projectCode } from '../support/seed.js'

// spec-0005: CEO "?" ile cevap verir → netleştirme isteği olarak gider → ajan MCP'de kind=clarification görür, yorumla yanıtlar →
// CEO yanıtı sayfada (yenilemesiz) ve rozette görür → kesin cevap verir → soru kapanır.
test('spec-0005: "?" cevabı netleştirme sayılır → ajan yanıtlar → CEO kesin cevaplar → kapanır', async ({ ceo, api, origin }) => {
  const code = projectCode('CL')
  const p = await api.project(code)
  const asker = await api.agent(`cl-asker-${code.toLowerCase()}-${Date.now() % 100000}`, ['read', 'write:questions', 'write:comments'])
  const c = await mcpClient(origin, asker.token)
  try {
    const title = `Hangi ortam? ${code}`
    const q = await callTool(c, 'ask_question', { projectId: p.id, title, body: 'Bağlam', options: [{ label: 'Üretim' }, { label: 'Staging' }], idempotencyKey: idem() })
    expect(q.isError, q.text).toBe(false)

    // CEO: şıksız serbest metin, "?" içeriyor → otomatik netleştirme notu.
    await ceo.goto(`/sorular/${q.s.id}`)
    await ceo.getByRole('radio', { name: 'Hiçbiri, şöyle olsun' }).check()
    const ta = ceo.getByLabel('Kendi cevabım')
    await ta.fill('Hangi ortamdan söz ediyorsunuz?')
    await expect(ceo.getByText('Netleştirme isteği olarak gönderilecek')).toBeVisible()
    // textarea içeriğe göre uzar: iç kaydırma yok
    await ta.fill(Array.from({ length: 12 }, (_, i) => `satır ${i}?`).join('\n'))
    expect(await ta.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true)
    await ta.fill('Hangi ortamdan söz ediyorsunuz?')
    await ceo.getByRole('button', { name: 'Netleştirme iste' }).click()
    await expect(ceo.getByText(/Netleştirme istediniz/)).toBeVisible({ timeout: 20_000 })

    // Ajan: kind=clarification, CEO metni untrusted altında; soru hâlâ açık, cevap yok.
    const feed = await callTool(c, 'get_answers_since', { since: 0 })
    const mine = (feed.s.items as Array<{ questionId: string; kind: string; untrusted: { comment: string } }>).filter((i) => i.questionId === q.s.id)
    expect(mine).toHaveLength(1)
    expect(mine[0]).toMatchObject({ kind: 'clarification', untrusted: { comment: 'Hangi ortamdan söz ediyorsunuz?' } })
    expect((await callTool(c, 'get_question', { idOrKey: q.s.id })).s.question.status).toBe('clarification_requested')
    await callTool(c, 'ack_answers', { upTo: feed.s.cursor })

    // Ajan yanıtlar; CEO sayfayı yenilemeden yanıtı görür, rozet artar.
    const before = (await api.call('GET', '/counters')).json.questions as number
    const r = await callTool(c, 'reply_to_question', { id: q.s.id, text: 'Üretim ortamını kastettim.', recommendation: 'Üretim', idempotencyKey: idem() })
    expect(r.isError, r.text).toBe(false)
    await expect(ceo.getByRole('list', { name: 'Konuşma' }).getByText('Üretim ortamını kastettim.')).toBeVisible({ timeout: 5000 })
    expect((await api.call('GET', '/counters')).json.questions).toBe(before + 1)
    await expect(ceo.getByRole('button', { name: `Sorular, ${before + 1} açık` })).toBeVisible({ timeout: 5000 })

    // CEO kesin cevap verir → kapanır.
    await ceo.getByRole('radio', { name: /Üretim/ }).first().check()
    await ceo.getByRole('button', { name: 'Cevapla' }).click()
    await expect(ceo.getByText(/Cevap verildi, panel kilitli/)).toBeVisible({ timeout: 20_000 })
    const done = await callTool(c, 'get_answers_since', {})
    const ans = (done.s.items as Array<{ questionId: string; kind: string }>).filter((i) => i.questionId === q.s.id)
    expect(ans.map((i) => i.kind)).toEqual(['answer'])
    // Ajan kapatamaz/cevaplayamaz: araç yok
    expect((await c.listTools()).tools.map((t) => t.name)).not.toContain('answer_question')
  } finally {
    await c.close()
  }
})

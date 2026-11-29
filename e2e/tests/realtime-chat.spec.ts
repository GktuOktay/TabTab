import { test, expect } from '../support/fixtures.js'
import { callTool, idem, mcpClient } from '../support/mcp.js'
import { projectCode } from '../support/seed.js'

// KA-44 (spec-0002): çıkış ölçütü. Ajan MCP ile soru açar → açık CEO sayfasında rozet YENİLEMEDEN (SSE) ≤ 2 sn'de artar →
// CEO cevaplar → ajan `get_answers_since` ile okur.
test('KA-44: MCP soru → rozet SSE ile ≤ 2 sn → CEO cevabı → ajan okur', async ({ ceo, api, origin }) => {
  const code = projectCode('RT')
  const p = await api.project(code)
  const asker = await api.agent(`rt-asker-${code.toLowerCase()}-${Date.now() % 100000}`, ['read', 'write:questions', 'write:comments'])
  const c = await mcpClient(origin, asker.token)
  try {
    // Açık sayfa: SSE bağlı olmalı (olay gelmeden önce bağlantı kurulmuş olsun).
    const sse = ceo.waitForResponse((r) => r.url().includes('/api/v1/events') && r.status() === 200)
    await ceo.goto('/')
    await sse
    const before = (await api.call('GET', '/counters')).json.questions as number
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

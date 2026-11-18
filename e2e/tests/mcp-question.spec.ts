import { test, expect } from '../support/fixtures.js'
import { callTool, idem, mcpClient } from '../support/mcp.js'
import { projectCode } from '../support/seed.js'

// KA-13: MCP'den açılan soru CEO'nun Sorular ekranında görünür; CEO cevabı (arayüz) MCP `get_answers_since` ile döner.
test('KA-13: MCP ask_question → Sorular ekranı → cevap → get_answers_since', async ({ ceo, api, origin }) => {
  const code = projectCode('MQ')
  const p = await api.project(code)
  const asker = await api.agent(`asker-${code.toLowerCase()}-${Date.now() % 100000}`, ['read', 'write:questions'])
  const c = await mcpClient(origin, asker.token)
  try {
    const tools = (await c.listTools()).tools.map((t) => t.name)
    expect(tools).toEqual(expect.arrayContaining(['ask_question', 'get_answers_since', 'ack_answers']))
    expect(tools).not.toContain('sign_spec') // CEO eylemi ajana verilmez

    const before = (await api.call('GET', '/counters')).json.questions as number
    const title = `Hangi veritabanı? ${code}`
    const q = await callTool(c, 'ask_question', { projectId: p.id, title, body: 'Bağlam metni', options: [{ label: 'SQLite', pros: 'basit', cons: 'tek yazıcı' }, { label: 'PostgreSQL', pros: 'ölçek', cons: 'işletme' }], recommendation: 'SQLite', source: 'spec §4', idempotencyKey: idem() })
    expect(q.isError, q.text).toBe(false)
    expect(q.s).toMatchObject({ status: 'open' })

    // REST: açık listede, sayaç +1, bildirim.
    const open = await api.call('GET', '/questions?f.status=open')
    expect(open.json.items.map((x: { id: string }) => x.id)).toContain(q.s.id)
    expect((await api.call('GET', '/counters')).json.questions).toBe(before + 1)
    expect((await api.call('GET', '/notifications')).json.items.some((n: { kind: string; recordId: string | null }) => n.kind === 'soru' && n.recordId === q.s.id)).toBe(true)

    // Arayüz: Sorular ekranında görünür; CEO cevaplar.
    await ceo.goto('/sorular')
    await expect(ceo.getByText(title).first()).toBeVisible()
    await ceo.goto(`/sorular/${q.s.id}`)
    await ceo.getByRole('radio', { name: /SQLite/ }).check()
    await ceo.getByLabel('Yorum (isteğe bağlı)').fill('SQLite olsun')
    await ceo.getByRole('button', { name: 'Cevapla' }).click()
    await expect(ceo.getByText(/Cevaplandı/).first()).toBeVisible()

    // MCP: cevap + imleç; en az bir kez teslim; ack sonrası boş.
    const first = await callTool(c, 'get_answers_since', { since: 0 })
    // Cevaplar tüm kayıtlardan gelir (başka testlerin soruları da olabilir): bizimki listede.
    const mine = (first.s.items as Array<{ questionId: string; untrusted: { comment: string } }>).filter((i) => i.questionId === q.s.id)
    expect(mine).toHaveLength(1)
    expect(mine[0]!.untrusted.comment).toBe('SQLite olsun')
    const cursor = first.s.cursor as number
    expect(cursor).toBeGreaterThan(0)
    expect((await callTool(c, 'get_answers_since', { since: 0 })).s).toEqual(first.s)
    expect((await callTool(c, 'ack_answers', { upTo: cursor })).s.cursor).toBe(cursor)
    expect((await callTool(c, 'get_answers_since', {})).s.items).toEqual([])
  } finally {
    await c.close()
  }
})

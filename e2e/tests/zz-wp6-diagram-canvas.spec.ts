import { test, expect, waitForBudget } from '../support/fixtures.js'
import { callTool, idem, mcpClient } from '../support/mcp.js'
import { projectCode } from '../support/seed.js'

// WP-6 (F-52..F-54, F-60): iki yönlü diyagram tuvali. CEO düğümü işaretler -> ajan MCP'den görür -> değişiklik önerir ->
// CEO tuvalde öneri katmanını (eklenen yeşil, silinen kırmızı, değişen kehribar) görür -> kabul eder -> yeni sürüm.
// Ayrıca iğne konuşması: ajan düğüme soru iğneler, CEO yanıtlar, ajan `answer_pin` ile yazar, CEO tuvalde görür.
// Dosya adı zz-: CEO bütçesi en sona; test başında ek pay beklenir.
test.describe.configure({ timeout: 180_000 })

const BODY = {
  nodes: [
    { id: 'form', label: 'Giriş formu', kind: 'süreç', status: 'done', x: 0, y: 0 },
    { id: 'karar', label: 'Doğrula', kind: 'karar', status: 'doing', x: 220, y: 0 },
    { id: 'son', label: 'Panel', kind: 'süreç', status: 'todo', x: 440, y: 0 },
  ],
  edges: [
    { id: 'e1', source: 'form', target: 'karar' },
    { id: 'e2', source: 'karar', target: 'son', label: 'geçerli' },
  ],
  steps: [{ nodes: ['form'], edges: [], text: 'Önce form doldurulur' }],
}

test('WP-6: CEO işaretler → ajan MCP ile görür → öneri katmanı → kabul → yeni sürüm', async ({ ceo, api, origin }) => {
  await waitForBudget(520)
  const code = projectCode('WP')
  const p = await api.project(code)
  const g = (await api.ok(api.call('POST', '/diagrams', { body: { projectId: p.id, title: `Giriş akışı ${code}`, body: BODY } }))).json
  const agent = await api.agent(`diyagram-${code.toLowerCase()}-${Date.now() % 100000}`, ['read', 'write:docs', 'write:comments', 'write:questions', 'write:issues'])
  const c = await mcpClient(origin, agent.token)
  try {
    // 1) CEO: düğümü seç, istek yaz, ajana işaretle.
    await ceo.goto(`/mimari?d=${g.id}`)
    const items = ceo.getByRole('region', { name: 'Öğeler' })
    await expect(items).toBeVisible()
    await items.getByRole('checkbox', { name: 'Doğrula', exact: true }).check()
    await ceo.getByRole('textbox', { name: 'İstek metni' }).fill('Doğrulamadan sonra ödeme adımı eksik')
    await ceo.getByRole('button', { name: 'Seçili düğümleri ajana işaretle' }).click()
    const marks = ceo.getByRole('region', { name: 'İşaretler' })
    await expect(marks).toContainText('Doğrulamadan sonra ödeme adımı eksik')

    // 2) Ajan MCP ile işareti ve bağlı işi görür.
    const read = await callTool(c, 'read_diagram', { idOrKey: g.id })
    expect(read.isError, read.text).toBe(false)
    expect(read.s.marks).toHaveLength(1)
    expect(read.s.marks[0]).toMatchObject({ nodeIds: ['karar'], baseVersion: 1 })
    expect(read.s.untrusted.marks[0].text).toBe('Doğrulamadan sonra ödeme adımı eksik')
    const issueKey = read.s.marks[0].issueKey as string
    const issues = await callTool(c, 'list_issues', {})
    expect(JSON.stringify(issues.s)).toContain(issueKey)

    // 3) Ajan: ödeme adımı ekler, "Panel"i yeniden adlandırır, e2'yi siler.
    const next = {
      nodes: [BODY.nodes[0], BODY.nodes[1], { ...BODY.nodes[2], label: 'Kontrol paneli' }, { id: 'odeme', label: 'Ödeme', kind: 'süreç', status: null, x: 440, y: 120 }],
      edges: [BODY.edges[0], { id: 'e3', source: 'karar', target: 'odeme', label: 'ödeme' }],
      steps: BODY.steps,
    }
    const pr = await callTool(c, 'propose_diagram_change', { idOrKey: g.id, body: next, summary: 'ödeme adımı', idempotencyKey: idem() })
    expect(pr.isError, pr.text).toBe(false)
    expect((await api.call('GET', `/diagrams/${g.id}`)).json.versionN).toBe(1) // doğrudan değişmez

    // 4) CEO: öneri katmanı. Eklenen yeşil, silinen kırmızı, değişen kehribar.
    await ceo.reload()
    await ceo.getByRole('combobox', { name: 'Öneri katmanı' }).selectOption({ index: 1 })
    const box = ceo.getByRole('group', { name: 'Öneri katmanı' })
    await expect(box).toContainText('2 eklenen') // ödeme düğümü + e3
    await expect(box).toContainText('1 silinen') // e2
    await expect(box).toContainText('1 değişen') // Panel
    await expect(ceo.locator('.react-flow__node.ov-added')).toContainText('Ödeme')
    await expect(ceo.locator('.react-flow__node.ov-changed')).toContainText('Kontrol paneli')
    await expect(ceo.locator('.react-flow__edge.ov-removed')).toHaveCount(1)
    const colors = await ceo.evaluate(() => ({
      added: getComputedStyle(document.querySelector('.react-flow__node.ov-added')!).borderTopColor,
      changed: getComputedStyle(document.querySelector('.react-flow__node.ov-changed')!).borderTopColor,
    }))
    expect(colors.added).not.toBe(colors.changed)

    // 5) CEO kabul eder: yeni sürüm (source=proposal).
    await box.getByRole('button', { name: /Öneriyi kabul et/ }).click()
    await expect.poll(async () => (await api.call('GET', `/diagrams/${g.id}`)).json.versionN).toBe(2)
    const vs = (await api.call('GET', `/diagrams/${g.id}/versions`)).json as Array<{ n: number; source: string }>
    expect(vs.map((v) => [v.n, v.source])).toEqual([[1, 'ui'], [2, 'proposal']])
    const after = await callTool(c, 'read_diagram', { idOrKey: g.id })
    expect(after.s.diagram.currentVersionN).toBe(2)
    expect(after.s.untrusted.body.nodes.map((n: { id: string }) => n.id)).toContain('odeme')
  } finally {
    await c.close()
  }
})

test('WP-6: CEO tuvali düzenler ve yeni sürüm olarak kaydeder; iğne konuşması iki yönlü; anlatım modu', async ({ ceo, api, origin }) => {
  await waitForBudget(520)
  // Tam ekran satır içi tuvalden (520px) uzun olmalı: 720px yükseklikte pay kalmıyor, testin kendi görünüm alanı.
  await ceo.setViewportSize({ width: 1280, height: 800 })
  const code = projectCode('WQ')
  const p = await api.project(code)
  const g = (await api.ok(api.call('POST', '/diagrams', { body: { projectId: p.id, title: `Akış ${code}`, body: BODY } }))).json
  const agent = await api.agent(`pin-${code.toLowerCase()}-${Date.now() % 100000}`, ['read', 'write:docs', 'write:comments', 'write:questions'])
  const c = await mcpClient(origin, agent.token)
  try {
    // Ajan: düğüme soru iğneler (soru açar + iğne).
    const q = await callTool(c, 'ask_question', { projectId: p.id, title: `Hata dalı nereye? ${code}`, idempotencyKey: idem() })
    expect(q.isError, q.text).toBe(false)
    const pinRes = await (await fetch(new URL(`/api/v1/diagrams/${g.id}/pins`, origin), { method: 'POST', headers: { authorization: `Bearer ${agent.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ nodeId: 'karar', questionId: q.s.id }) })).json()
    expect(pinRes.nodeId).toBe('karar')

    await ceo.goto(`/mimari?d=${g.id}`)
    const items = ceo.getByRole('region', { name: 'Öğeler' })
    await items.getByRole('checkbox', { name: 'Doğrula', exact: true }).check()
    const thread = ceo.getByTestId('pin-thread')
    await expect(thread).toContainText(`Hata dalı nereye? ${code}`)
    await thread.getByRole('textbox', { name: /Yanıt \(/ }).fill('Hata sayfasına gitsin')
    await thread.getByRole('button', { name: 'Yanıtla' }).click()
    await expect(thread).toContainText('Hata sayfasına gitsin')

    // Ajan: konuşmayı MCP'den okur ve answer_pin ile yazar; CEO tuvalde görür.
    const read = await callTool(c, 'read_diagram', { idOrKey: g.id })
    expect(read.s.pins).toHaveLength(1)
    expect(read.s.untrusted.pins[0].messages.map((m: { text: string }) => m.text)).toEqual(['Hata sayfasına gitsin'])
    const ans = await callTool(c, 'answer_pin', { idOrKey: g.id, pinId: read.s.pins[0].id, text: '<b>Tamam</b>, hata sayfasına bağlıyorum', idempotencyKey: idem() })
    expect(ans.isError, ans.text).toBe(false)
    await ceo.reload()
    await items.getByRole('checkbox', { name: 'Doğrula', exact: true }).check()
    await expect(ceo.getByTestId('pin-thread')).toContainText('<b>Tamam</b>, hata sayfasına bağlıyorum') // düz metin
    await expect(ceo.locator('.b3-msg b')).toHaveCount(0)

    // CEO: düğüm ekler, etiketler, bağlar, yeni sürüm olarak kaydeder (If-Match).
    await ceo.getByRole('button', { name: 'Düğüm ekle' }).click()
    await ceo.getByRole('textbox', { name: 'Düğüm etiketi' }).fill('Hata sayfası')
    await items.getByRole('checkbox', { name: 'Doğrula', exact: true }).check()
    await ceo.getByRole('button', { name: 'Seçili iki düğümü bağla' }).click()
    await ceo.getByRole('textbox', { name: 'Sürüm notu' }).fill('hata dalı')
    await ceo.getByRole('button', { name: 'Kaydet (yeni sürüm)' }).click()
    await expect.poll(async () => (await api.call('GET', `/diagrams/${g.id}`)).json.versionN).toBe(2)
    const saved = (await api.call('GET', `/diagrams/${g.id}`)).json
    expect(saved.body.nodes.map((n: { label: string }) => n.label)).toContain('Hata sayfası')
    expect(saved.body.edges).toHaveLength(3)
    expect(saved.body.steps).toHaveLength(1)
    expect(((await api.call('GET', `/diagrams/${g.id}/versions`)).json as Array<{ summary: string }>)[1]!.summary).toBe('hata dalı')

    // Anlatım modu
    await ceo.getByRole('button', { name: 'Anlatım modu' }).click()
    await expect(ceo.getByTestId('narration-caption')).toHaveText('Önce form doldurulur')

    // Tam ekran: araç çubuğu + anlatım dahil tüm panel; tuval yeniden sığar; mini harita düğmesi; Esc (kaplama yedeği) kapatır.
    const panel = ceo.getByTestId('canvas-panel')
    const flow = panel.locator('.b3-flow')
    const before = (await flow.boundingBox())!
    await panel.getByRole('button', { name: 'Tam ekran' }).click()
    await expect(panel).not.toHaveAttribute('data-fullscreen', 'off')
    await expect(panel.getByTestId('narration-caption')).toBeVisible()
    await expect.poll(async () => (await flow.boundingBox())!.height).toBeGreaterThan(before.height)
    await expect(panel.locator('.react-flow__node').first()).toBeVisible()
    await expect(panel.locator('.react-flow__minimap')).toHaveCount(1)
    await panel.getByRole('button', { name: 'Mini haritayı göster/gizle' }).click()
    await expect(panel.locator('.react-flow__minimap')).toHaveCount(0)
    await panel.getByRole('button', { name: 'Tam ekrandan çık' }).click()
    await expect(panel).toHaveAttribute('data-fullscreen', 'off')
    await ceo.evaluate(() => {
      HTMLElement.prototype.requestFullscreen = () => Promise.reject(new Error('reddedildi'))
    })
    await panel.getByRole('button', { name: 'Tam ekran' }).click()
    await expect(panel).toHaveAttribute('data-fullscreen', 'overlay')
    await ceo.keyboard.press('Escape')
    await expect(panel).toHaveAttribute('data-fullscreen', 'off')
  } finally {
    await c.close()
  }
})

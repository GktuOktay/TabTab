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

test('WP-6: mimari salt okunur; ajan önerir → öneri yalnız listelenir, doğrudan değişmez', async ({ ceo, api, origin }) => {
  await waitForBudget(520)
  const code = projectCode('WP')
  const p = await api.project(code)
  const g = (await api.ok(api.call('POST', '/diagrams', { body: { projectId: p.id, title: `Giriş akışı ${code}`, body: BODY } }))).json
  const agent = await api.agent(`diyagram-${code.toLowerCase()}-${Date.now() % 100000}`, ['read', 'write:docs', 'write:comments', 'write:questions', 'write:issues'])
  const c = await mcpClient(origin, agent.token)
  try {
    // 1) Mimari sayfası insan için salt okunurdur: düzenleme, işaretleme ve öneri kabul araçları yoktur.
    await ceo.goto(`/mimari?d=${g.id}`)
    await expect(ceo.getByTestId('canvas-panel')).toBeVisible()
    for (const n of ['Düğüm ekle', 'Kaydet (yeni sürüm)', 'Seçili düğümleri ajana işaretle']) await expect(ceo.getByRole('button', { name: n })).toHaveCount(0)
    await expect(ceo.getByRole('region', { name: 'Öğeler' })).toHaveCount(0)

    // 2) Ajan MCP ile diyagramı okur.
    const read = await callTool(c, 'read_diagram', { idOrKey: g.id })
    expect(read.isError, read.text).toBe(false)

    // 3) Ajan: ödeme adımı ekler, "Panel"i yeniden adlandırır, e2'yi siler.
    const next = {
      nodes: [BODY.nodes[0], BODY.nodes[1], { ...BODY.nodes[2], label: 'Kontrol paneli' }, { id: 'odeme', label: 'Ödeme', kind: 'süreç', status: null, x: 440, y: 120 }],
      edges: [BODY.edges[0], { id: 'e3', source: 'karar', target: 'odeme', label: 'ödeme' }],
      steps: BODY.steps,
    }
    const pr = await callTool(c, 'propose_diagram_change', { idOrKey: g.id, body: next, summary: 'ödeme adımı', idempotencyKey: idem() })
    expect(pr.isError, pr.text).toBe(false)
    expect((await api.call('GET', `/diagrams/${g.id}`)).json.versionN).toBe(1) // doğrudan değişmez

    // 4) CEO: öneri Öneriler sekmesinde listelenir; Kabul/Reddet arayüzden verilir (onay benzeri karar).
    await ceo.reload()
    await ceo.getByRole('tab', { name: /Öneriler/ }).click()
    await expect(ceo.getByText('ödeme adımı')).toBeVisible()
    await expect(ceo.getByRole('button', { name: 'Reddet' })).toBeVisible()
    await ceo.getByRole('button', { name: /Kabul et/ }).click()
    await expect.poll(async () => (await api.call('GET', `/diagrams/${g.id}`)).json.versionN).toBe(2)
  } finally {
    await c.close()
  }
})

test('WP-6: tuval salt okunur; anlatım modu ve tam ekran', async ({ ceo, api, origin }) => {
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

    // Ajan: konuşmayı MCP'den okur ve answer_pin ile yazar (iğne/yanıt arayüzde yok; mimari salt okunur).
    const read = await callTool(c, 'read_diagram', { idOrKey: g.id })
    expect(read.s.pins).toHaveLength(1)
    const ans = await callTool(c, 'answer_pin', { idOrKey: g.id, pinId: read.s.pins[0].id, text: 'Tamam, hata sayfasına bağlıyorum', idempotencyKey: idem() })
    expect(ans.isError, ans.text).toBe(false)

    await ceo.goto(`/mimari?d=${g.id}`)
    await expect(ceo.getByTestId('pin-thread')).toHaveCount(0)
    await expect(ceo.getByRole('button', { name: 'Düğüm ekle' })).toHaveCount(0)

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

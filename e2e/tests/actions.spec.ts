import { test, expect } from '../support/fixtures.js'
import { projectCode } from '../support/seed.js'

// KA-28 (E2E yarısı): http modunda eylemler API'den çalışır. Arayüzden: karar kabulü (WebAuthn), iş yorumu; denetim listesi
// ve sunucu durumu REST ile doğrulanır. İş taşıma, bildirim okundu, soru cevabı: aşağıda API ve mcp-question.spec.ts.
test('KA-28: karar kabulü (passkey), iş yorumu, denetim listesi', async ({ ceo, api }) => {
  const code = projectCode('AC')
  const p = await api.project(code)

  // Karar: soru → cevap → karar (proposed) API; kabul arayüzden (passkey).
  const q = (await api.ok(api.call('POST', '/questions', { body: { projectId: p.id, title: `Kabul sorusu ${code}`, options: [{ label: 'Seçenek A', pros: 'x', cons: 'y' }, { label: 'Seçenek B', pros: 'x', cons: 'y' }] } }))).json
  const detail = await api.ok(api.call('GET', `/questions/${q.id}`))
  const ans = await api.ok(api.call('POST', `/questions/${q.id}/answer`, { match: detail.etag!, body: { optionId: detail.json.options[0].id } }))
  const dec = await api.ok(api.call('POST', `/questions/${q.id}:to-decision`, { match: ans.etag! }))
  expect(dec.json.status).toBe('proposed')
  await ceo.goto(`/kararlar/${dec.json.id}`)
  await ceo.getByRole('radio', { name: /Seçenek A/ }).check()
  await ceo.getByRole('button', { name: 'Kabul et' }).click()
  await expect(ceo.getByText('Kabul edildi').first()).toBeVisible()
  expect((await api.call('GET', `/decisions/${dec.json.id}`)).json.status).toBe('accepted')

  // İş: yorum ve taşıma API'den; arayüz yalnız gösterir.
  const issue = (await api.ok(api.call('POST', '/issues', { body: { projectId: p.id, title: `Eylem işi ${code}` } }))).json
  await api.ok(api.call('POST', `/issues/${issue.id}/comments`, { body: { text: 'E2E yorumu' } }))
  await ceo.goto(`/isler/${issue.id}`)
  await expect(ceo.getByText('E2E yorumu').first()).toBeVisible()
  await expect(ceo.getByLabel('Yorum yaz')).toHaveCount(0)
  const cur = await api.ok(api.call('GET', `/issues/${issue.id}`))
  const moved = await api.call('POST', `/issues/${issue.id}:move`, { match: cur.etag!, body: { status: 'doing' } })
  expect(moved.status, JSON.stringify(moved.json)).toBe(200)
  expect(moved.json.status).toBe('doing')

  // Bildirim okundu.
  const notes = (await api.ok(api.call('GET', '/notifications'))).json.items as Array<{ id: string; read: boolean }>
  const unread = notes.find((n) => !n.read)
  if (unread) {
    const r = await api.call('POST', '/notifications:mark-read', { body: { ids: [unread.id] } })
    expect(r.status, JSON.stringify(r.json)).toBe(200)
    expect(r.json.count).toBe(1)
  }

  // Denetim: arayüzde liste, REST'te zincir geçerli ve eylemler kayıtlı.
  await ceo.goto('/ayarlar?t=denetim')
  await ceo.waitForLoadState('networkidle')
  await expect(ceo.getByRole('main')).toContainText(/Karar|acceptDecision|kabul/i)
  const audit = await api.ok(api.call('GET', `/audit?action=acceptDecision`))
  expect(audit.json.items.length).toBeGreaterThan(0)
  expect((await api.ok(api.call('GET', '/audit/verify'))).json).toMatchObject({ ok: true })
})

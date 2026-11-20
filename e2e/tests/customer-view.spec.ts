import { test, expect, waitForBudget } from '../support/fixtures.js'
import { BODY_V1, projectCode } from '../support/seed.js'

const SECRET = 'GIZLIKAYIT'

// KA-7 (F-3): müşteri görünümünde iç kayıt hiçbir yüzeyde (ekran, bildirim, palet, API) görünmez. Seed'siz: kayıtlar
// `PATCH …/visibility` ile müşteri-görünür yapılır.
test('KA-7: müşteri görünümünde iç kayıt yok', async ({ ceo, api }) => {
  // Test gövdesi ~30 API çağrısı ve iki ekran turu yapar: CEO kovası (600/dk) dolu başlarsa 429 beklemeleri 150 sn testi aşar.
  // Başlamadan kovada yer aç.
  await waitForBudget(60)
  const code = projectCode('CV')
  const p = await api.project(code, `Açık proje ${code}`)
  await api.setVisibility('projects', p.id, 'customer')

  const openQ = (await api.ok(api.call('POST', '/questions', { body: { projectId: p.id, title: `Acik soru ${code}`, options: [{ label: 'A', pros: 'x', cons: 'y' }, { label: 'B', pros: 'x', cons: 'y' }] } }))).json
  await api.setVisibility('questions', openQ.id, 'customer')
  await api.ok(api.call('POST', '/questions', { body: { projectId: p.id, title: `${SECRET} soru ${code}`, options: [{ label: 'A', pros: 'x', cons: 'y' }, { label: 'B', pros: 'x', cons: 'y' }] } }))
  const spec = await api.spec(p.id, 2, `${SECRET} spec ${code}`, BODY_V1, `${SECRET} karar sorusu ${code}`)
  const openIssue = (await api.ok(api.call('POST', '/issues', { body: { projectId: p.id, title: `Acik is ${code}`, specRef: spec.id, status: 'todo' } }))).json
  await api.setVisibility('issues', openIssue.id, 'customer')
  const secretIssue = (await api.ok(api.call('POST', '/issues', { body: { projectId: p.id, title: `${SECRET} is ${code}` } }))).json

  await ceo.goto('/')
  await ceo.waitForLoadState('networkidle') // ilk yükleme bitmeden tıklama, oturum sorgusuyla yarışabilir
  const toggle = ceo.getByRole('switch', { name: 'Müşteri görünümü' })
  // Kök neden (yük altında kayma): tıklama ile oturum güncellemesi yarışıyor; ayrıca CEO kovası (600/dk, kayan pencere) doluysa sunucu
  // 429 + Retry-After döner. Eylemi yanıtıyla eşle, 429'da bildirilen süre kadar bekleyip yeniden dene (süre tahmini yok).
  // 429 yanıtında anahtar değişmemiştir: tıklamayı yalnız pencere açılıp yanıt 2xx olunca kabul ederiz (toPass aralıklarla yeniden dener).
  await expect(async () => {
    const switched = ceo.waitForResponse((r) => r.url().includes('/me/customer-view') && r.request().method() !== 'GET', { timeout: 30_000 })
    await toggle.click()
    const res = await switched
    expect(res.ok(), `müşteri görünümü anahtarı ${res.status()}`).toBe(true)
  }).toPass({ timeout: 90_000, intervals: [2_000, 4_000, 8_000] })
  try {
    await expect.poll(async () => (await api.call('GET', '/me')).json.customerView, { timeout: 30_000, intervals: [500, 1_000, 2_000] }).toBe(true)

    // API (aynı oturum, müşteri görünümü açık): hiçbir yanıtta iç kayıt yok.
    const notes = await api.call('GET', '/notifications')
    expect(notes.status).toBe(200)
    expect(JSON.stringify(notes.json)).not.toContain(SECRET)
    const counters = await api.call('GET', `/counters?project=${code}`)
    expect(counters.json.questions).toBe(1)
    const search = await api.call('GET', `/issues?f.q=${SECRET}&project=${code}`)
    expect(search.json.items).toEqual([])
    expect(search.json.total ?? 0).toBe(0)
    const qs = await api.call('GET', `/questions?f.status=open&project=${code}`)
    expect(qs.json.items.map((q: { title: string }) => q.title)).toEqual([`Acik soru ${code}`])
    expect(JSON.stringify((await api.call('GET', '/specs')).json)).not.toContain(SECRET)
    expect((await api.call('GET', `/issues/${secretIssue.id}`)).status).toBe(404)
    for (const path of ['/audit', '/agents', '/openapi.json']) expect((await api.call('GET', path)).status, path).toBe(404)
    const shown = await api.call('GET', `/issues/${openIssue.id}`)
    // Spec metni `blockedBy` der; sunucu iç spec referansını `specRef: 'spec_pending'` ile döner, `blockedBy` hiç yok (bkz. rapor).
    expect(shown.json.specRef).toBe('spec_pending')
    expect(JSON.stringify(shown.json)).not.toContain(spec.key)
    expect(JSON.stringify(shown.json)).not.toContain(spec.id)
    const write = await api.call('POST', '/issues', { body: { projectId: p.id, title: 'yazma' } })
    expect([write.status, write.json.code]).toEqual([403, 'customer_view_readonly'])

    // Ekranlar: iç başlık yok, müşteri-görünür kayıt var.
    for (const path of ['/', '/isler', '/sorular', '/specler', '/kararlar', '/projeler']) {
      await ceo.goto(path)
      await expect(ceo.getByRole('main')).toBeVisible()
      await ceo.waitForLoadState('networkidle')
      expect(await ceo.locator('body').innerText(), path).not.toContain(SECRET)
    }
    await ceo.goto('/isler')
    await expect(ceo.getByText(`Acik is ${code}`).first()).toBeVisible({ timeout: 30_000 })
    await ceo.goto('/sorular')
    await expect(ceo.getByText(`Acik soru ${code}`).first()).toBeVisible({ timeout: 30_000 })

    // Bildirim merkezi ve komut paleti.
    await ceo.locator('button.ibtn[aria-label^="Bildirimler"]').click()
    await ceo.waitForLoadState('networkidle')
    expect(await ceo.locator('body').innerText()).not.toContain(SECRET)
    await ceo.keyboard.press('Escape')
    await ceo.keyboard.press('Control+k')
    await ceo.getByRole('combobox', { name: 'Komut ara' }).fill(SECRET)
    await expect(ceo.getByRole('dialog', { name: 'Komut paleti' })).toBeVisible()
    // Palet aranan metni "sonuç yok" satırında yankılar; sonuç seçeneklerinde iç kayıt olmamalı.
    expect((await ceo.getByRole('dialog', { name: 'Komut paleti' }).getByRole('option').allInnerTexts()).join('|')).not.toContain(SECRET)
    await ceo.keyboard.press('Escape')
  } finally {
    await api.call('PUT', '/me/customer-view', { body: { on: false } })
  }

  // Görünüm kapanınca iç kayıt geri gelir (sunucu süzmesi oturuma bağlıdır).
  expect((await api.call('GET', `/issues/${secretIssue.id}`)).status).toBe(200)
})

import { readFileSync } from 'node:fs'
import { test, expect, waitForBudget } from '../support/fixtures.js'
import { projectCode } from '../support/seed.js'

// Dosya adı zz-: en sona kalır (CEO kovası). WP-8 (F-40, F-43, F-77, F-97): müşteri planı ve teknik plan iki ayrı sekme; müşteri planı
// müşteriye açık kayıtlardan derlenir; kalemler teknik kayıtlara bağlıdır; HTML dışa aktarma iç kayıt (kanarya) içermez.
test.describe.configure({ timeout: 180_000 })

const CANARY = 'KANARYA-GIZLI-W8'

test('WP-8: müşteri planını aç, kalem + bağ, HTML dışa aktar — iç kayıt (kanarya) hiçbir yerde yok', async ({ ceo, api }) => {
  await waitForBudget(300)
  const code = projectCode('WP')
  const p = await api.project(code, `Plan projesi ${code}`)
  await api.setVisibility('projects', p.id, 'customer')

  const open = (await api.ok(api.call('POST', '/phases', { body: { projectId: p.id, title: `Aşama ${code}`, start: '2026-01-01', end: '2026-03-01', customerSummary: 'Temel kurulum', visibility: 'customer' } }))).json
  await api.ok(api.call('POST', '/phases', { body: { projectId: p.id, title: `${CANARY} faz`, start: '2026-02-01', end: '2026-04-01', customerSummary: `${CANARY} özet` } }))
  await api.ok(api.call('POST', '/requirements', { body: { projectId: p.id, title: `Müşteri isteği ${code}`, visibility: 'customer' } }))
  await api.ok(api.call('POST', '/requirements', { body: { projectId: p.id, title: `${CANARY} ister`, acceptance: [`${CANARY} kabul`] } }))
  const issueOpen = (await api.ok(api.call('POST', '/issues', { body: { projectId: p.id, title: `Açık iş ${code}`, visibility: 'customer' } }))).json
  const issueSecret = (await api.ok(api.call('POST', '/issues', { body: { projectId: p.id, title: `${CANARY} iş` } }))).json

  // Çok projeli kapsamda Plan sayfası proje seçici gösterir (tek projede göstermez): bu testin projesi seçilir.
  const pick = async () => {
    const box = ceo.getByLabel('Proje', { exact: true })
    await expect(ceo.getByRole('heading', { name: 'Plan', level: 1 })).toBeVisible({ timeout: 30_000 })
    await ceo.waitForLoadState('networkidle')
    if ((await box.count()) > 0) {
      await expect(box.locator('option', { hasText: `Plan projesi ${code}` })).toBeAttached({ timeout: 30_000 })
      await box.selectOption({ label: `${code.slice(0, 2)} · Plan projesi ${code}` })
    }
  }

  // Planı arayüzden aç: iki ayrı sekme, belgeler yoksa "Plan belgelerini aç".
  await ceo.goto('/plan?plan=musteri')
  await pick()
  await expect(ceo.getByRole('tab', { name: 'Müşteri planı' })).toBeVisible({ timeout: 30_000 })
  await expect(ceo.getByRole('tab', { name: 'Teknik plan' })).toBeVisible()
  await expect(ceo.getByText(`Aşama ${code}`).first()).toBeVisible({ timeout: 30_000 })
  await ceo.getByRole('button', { name: 'Plan belgelerini aç' }).click()
  await expect(ceo.getByRole('link', { name: 'Teknik plan belgesi' })).toBeVisible({ timeout: 30_000 })

  // Kalem ekle ve iki işe (biri iç) bağla.
  await ceo.getByLabel('Kalem başlığı').fill('Giriş ekranı teslimi')
  const link = ceo.getByLabel('Teknik kayda bağla')
  await link.selectOption({ label: `İş · ${issueOpen.key} Açık iş ${code}` })
  await link.selectOption({ label: `İş · ${issueSecret.key} ${CANARY} iş` })
  await ceo.getByRole('button', { name: 'Kalem ekle' }).click()
  const items = ceo.getByRole('list', { name: 'Kalemler' })
  await expect(items.getByText('Giriş ekranı teslimi')).toBeVisible({ timeout: 30_000 })
  await expect(items.getByRole('link', { name: `Teknik kayıt ${issueOpen.key}` })).toBeVisible()
  await expect(items.getByText('(iç)')).toBeVisible()

  // Müşteri özeti sayfası (müşterinin göreceği kısım) kanarya taşımaz.
  const summary = ceo.getByRole('region', { name: 'Takvim ve ilerleme' })
  await expect(summary.getByText(`Aşama ${code}`)).toBeVisible()
  const sections = ['Takvim ve ilerleme', 'İstekler', 'Planlanan teslimler']
  for (const name of sections) expect(await ceo.getByRole('region', { name }).innerText(), name).not.toContain(CANARY)

  // Teknik plan sekmesi: yol haritası + eşleşme, çapraz bağ geri döner.
  await ceo.getByRole('tab', { name: 'Teknik plan' }).click()
  await expect(ceo.getByText('Müşteri planı ile eşleşme')).toBeVisible()
  await expect(ceo.getByRole('list', { name: 'Müşteri planı kalemleri ve teknik karşılıkları' }).getByText('Giriş ekranı teslimi')).toBeVisible()
  await ceo.getByRole('button', { name: 'Müşteri planı sekmesi' }).click()
  await expect(ceo.getByRole('button', { name: /Yazdır/ })).toBeVisible()

  // HTML dışa aktarma: indirilen dosya betiksiz, kendi içinde yeterli ve kanarya içermez.
  const [download] = await Promise.all([ceo.waitForEvent('download'), ceo.getByRole('link', { name: /HTML olarak indir/ }).click()])
  expect(download.suggestedFilename()).toBe(`musteri-plani-${code.toLowerCase()}.html`)
  const html = readFileSync((await download.path())!, 'utf8')
  expect(html).not.toContain(CANARY)
  expect(html).not.toMatch(/<script/i)
  expect(html).not.toMatch(/<[^>]*\s(src|href)=/i)
  expect(html).toContain(`Aşama ${code}`)
  expect(html).toContain('Giriş ekranı teslimi')
  expect(html).toContain(`Müşteri isteği ${code}`)

  // API (aynı oturum): özet ve dışa aktarma yanıtları da temiz; teknik plan müşteri görünümünde yok.
  const sum = await api.call('GET', `/projects/${p.id}/plans/customer-summary`)
  expect(sum.status).toBe(200)
  expect(JSON.stringify(sum.json)).not.toContain(CANARY)
  expect(sum.json.phases.map((f: { key: string }) => f.key)).toEqual([open.key])
  const exp = await api.call('GET', `/projects/${p.id}/plans/customer-export?format=html`)
  expect(exp.status).toBe(200)
  expect(String(exp.json)).not.toContain(CANARY)

  // Müşteri görünümü: yalnız müşteri planı (teknik plan sekmesi yok), kanarya yok.
  await api.ok(api.call('PUT', '/me/customer-view', { body: { on: true } }))
  try {
    await ceo.goto('/plan')
    await pick()
    await expect(ceo.getByRole('tab', { name: 'Teknik plan' })).toHaveCount(0)
    await expect(ceo.getByText(`Aşama ${code}`).first()).toBeVisible({ timeout: 30_000 })
    expect(await ceo.locator('main').innerText()).not.toContain(CANARY)
    const view = await api.call('GET', `/projects/${p.id}/plans`)
    expect(view.json.technicalDocId).toBeNull()
    expect(JSON.stringify(view.json)).not.toContain(CANARY)
  } finally {
    await api.ok(api.call('PUT', '/me/customer-view', { body: { on: false } }))
  }
})

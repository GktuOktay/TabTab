import { join } from 'node:path'
import { test, expect, waitForBudget } from '../support/fixtures.js'
import { CeoApi } from '../support/ceo-api.js'
import { ADMIN, createAdminViaUi } from '../support/admin.js'
import { startSecondStack, type SecondStack } from '../support/second-stack.js'
import { projectCode } from '../support/seed.js'

// Taşıma (spec-0008): arayüzden dışa aktar (şifreli) → ikinci sunucu örneğinde içe aktar → kayıtlar görünür.
// Dosya adı zz-: CEO bütçesi en sona. İkinci örnek global kurulumun derlemesini yeniden kullanır (support/second-stack.ts).
test.describe.configure({ timeout: 180_000 })

let second: SecondStack
test.beforeAll(async () => {
  second = await startSecondStack()
})
test.afterAll(async () => {
  await second?.stop()
})

test('taşıma: projeyi arayüzden dışa aktar, ikinci sunucuda içe aktar, kayıtlar görünür', async ({ ceo, api, browser }, testInfo) => {
  await waitForBudget(250)
  const code = projectCode('TS')
  const p = await api.project(code)
  const issue = (await api.ok(api.call('POST', '/issues', { body: { projectId: p.id, title: `Taşınacak iş ${code}` } }))).json
  await api.ok(api.call('POST', '/documents', { body: { projectId: p.id, title: `Taşınan belge ${code}`, body: '# Belge\n\ntaşıma içeriği' } }))

  // 1) kaynak: Ayarlar > Taşıma > Dışa aktar
  await ceo.goto('/ayarlar?t=tasima')
  await expect(ceo.getByRole('heading', { name: 'Taşıma' })).toBeVisible()
  await ceo.getByLabel(new RegExp(`^${code} ·`)).check()
  await ceo.getByLabel('Paket parolası').fill('tasima-parola-1')
  await ceo.getByLabel('Parola (tekrar)').fill('tasima-parola-1')
  await ceo.getByRole('button', { name: 'Dışa aktar', exact: true }).click()
  const link = ceo.getByRole('link', { name: /İndir/ })
  await expect(link).toBeVisible({ timeout: 60_000 })
  await expect(ceo.getByText('Şifreli')).toBeVisible()
  const [download] = await Promise.all([ceo.waitForEvent('download'), link.click()])
  const file = join(testInfo.outputDir, download.suggestedFilename())
  await download.saveAs(file)
  expect(download.suggestedFilename()).toMatch(new RegExp(`^tabtab-${code}-\\d{8}\\.tabtab$`))

  // 2) ikinci örnek: yönetici + oturum, sonra arayüzden içe aktar
  const ctx = await browser.newContext({ baseURL: second.origin })
  try {
    const page = await ctx.newPage()
    await page.goto('/baslangic')
    await createAdminViaUi(page, ADMIN)
    const api2 = new CeoApi(page)
    for (const id of ['ortam', 'yedek']) expect((await api2.call('POST', `/setup/steps/${id}:complete`, { body: {} })).status, id).toBe(200)
    expect((await api2.call('POST', '/setup/steps/proje:skip', { body: {} })).status).toBe(200)
    expect((await api2.call('GET', '/projects')).json.items ?? []).toHaveLength(0)

    await page.goto('/ayarlar?t=tasima')
    await page.getByRole('radio', { name: 'İçe aktar' }).click()
    await page.getByLabel('Taşıma paketi (.tabtab)').setInputFiles(file)
    await page.getByLabel(/Paket parolası/).fill('tasima-parola-1')
    await page.getByRole('button', { name: 'Yükle ve çözümle' }).click()
    const report = page.getByRole('table', { name: 'Çözümleme raporu' })
    await expect(report).toBeVisible({ timeout: 30_000 })
    await expect(report.getByRole('row', { name: new RegExp(code) })).toBeVisible()
    await page.getByRole('button', { name: 'İçe aktar', exact: true }).click()
    await expect(page.getByText('Uygulandı', { exact: true })).toBeVisible({ timeout: 60_000 })

    // 3) kayıtlar ikinci örnekte görünür (API + arayüz)
    const projects = (await api2.call('GET', '/projects')).json as { items: Array<{ code?: string; key?: string }> }
    expect(projects.items.map((x) => x.code ?? x.key)).toContain(code)
    const issues = (await api2.call('GET', '/issues')).json as { items: Array<{ key: string; title: string }> }
    expect(issues.items.find((i) => i.key === issue.key)?.title).toBe(`Taşınacak iş ${code}`)
    await page.goto('/belgeler')
    await expect(page.getByText(`Taşınan belge ${code}`).first()).toBeVisible({ timeout: 20_000 })
  } finally {
    await ctx.close()
  }
})

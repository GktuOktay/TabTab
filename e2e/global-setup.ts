import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, expect } from '@playwright/test'
import { ADMIN, createAdminViaUi } from './support/admin.js'
import { CeoApi } from './support/ceo-api.js'
import { startStack } from './support/stack.js'

// Sunucu + ön yüz derlemesi + süper admin oluşturma (kurulum sihirbazının 1. adımı, parola; ADR-0008). Oturum dosyaya yazılır;
// testler yeni bağlamlarda aynı oturumu storageState ile yükler. Passkey yoktur (isteğe bağlı yol zz-second-passkey'de sınanır).
export default async function globalSetup(): Promise<() => Promise<void>> {
  const stack = await startStack()
  process.env.E2E_ORIGIN = stack.origin
  process.env.E2E_STATE = join(stack.dir, 'state.json')
  process.env.E2E_DB = stack.dbFile
  process.env.E2E_DIR = stack.dir

  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ baseURL: stack.origin })
    const page = await context.newPage()
    // Kurulum istekleri de CEO kovasını (600/dk) tüketir: işçilerin bütçe hesabı bunları başlangıç damgası olarak alır (kısa koşularda pencere hâlâ açıktır).
    const setupStamps: number[] = []
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) setupStamps.push(Date.now())
    })
    await page.goto('/baslangic')
    await createAdminViaUi(page, ADMIN)
    // Gerçek arayüz akışı: admin adımından sonra sihirbaz ortam kontrolüne geçer (gerekli adımlar bitmedi).
    // Sihirbazın kendisi 00-setup-wizard.spec.ts'te ayrı bir taze kurulumla sınanır; burada öteki testler için gerekli adımlar API ile kapatılır.
    const setup = new CeoApi(page)
    for (const id of ['ortam', 'yedek']) expect((await setup.call('POST', `/setup/steps/${id}:complete`, { body: {} })).status, id).toBe(200)
    expect((await setup.call('POST', '/setup/steps/proje:skip', { body: {} })).status).toBe(200)
    await page.goto('/')
    // Başarı = kabuk (Hesap düğmesi) açılır.
    await expect(page.getByRole('button', { name: 'Hesap' })).toBeVisible({ timeout: 20_000 })
    writeFileSync(process.env.E2E_STATE, JSON.stringify({ storage: await context.storageState() }))
    process.env.E2E_SETUP_STAMPS = JSON.stringify(setupStamps)
  } finally {
    await browser.close()
  }
  return async () => {
    if (process.env.E2E_KEEP_LOGS) console.log(stack.logs.join(''))
    await stack.stop()
  }
}

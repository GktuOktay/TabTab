import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, expect } from '@playwright/test'
import { CeoApi } from './support/ceo-api.js'
import { startStack } from './support/stack.js'
import { addAuthenticator } from './support/webauthn.js'

// Sunucu + ön yüz derlemesi + ilk passkey kaydı (enroll-code CLI → /kurulum arayüzü, sanal authenticator). Kimlik bilgisi ve oturum
// dosyaya yazılır; testler yeni bağlamlarda aynı passkey'i sanal authenticator'a geri yükler.
export default async function globalSetup(): Promise<() => Promise<void>> {
  const stack = await startStack()
  process.env.E2E_ORIGIN = stack.origin
  process.env.E2E_STATE = join(stack.dir, 'state.json')
  process.env.E2E_DB = stack.dbFile
  process.env.E2E_DIR = stack.dir

  const code = stack.cli('enroll-code').trim()
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ baseURL: stack.origin })
    const page = await context.newPage()
    // Kurulum istekleri de CEO kovasını (600/dk) tüketir: işçilerin bütçe hesabı bunları başlangıç damgası olarak alır (kısa koşularda pencere hâlâ açıktır).
    const setupStamps: number[] = []
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) setupStamps.push(Date.now())
    })
    const auth = await addAuthenticator(context, page)
    await page.goto('/kurulum')
    await page.getByLabel('Kayıt kodu').fill(code)
    await page.getByRole('button', { name: 'Passkey kaydet' }).click()
    // Gerçek arayüz akışı: kayıttan sonra uygulama kurulum sihirbazına (/baslangic) yönlendirir (gerekli adımlar bitmedi).
    // Sihirbazın kendisi 00-setup-wizard.spec.ts'te ayrı bir taze kurulumla sınanır; burada öteki testler için gerekli adımlar API ile kapatılır.
    await expect(page.getByRole('heading', { name: 'Ortam kontrolü' })).toBeVisible({ timeout: 20_000 })
    const setup = new CeoApi(page)
    for (const id of ['ortam', 'passkey', 'yedek']) expect((await setup.call('POST', `/setup/steps/${id}:complete`, { body: {} })).status, id).toBe(200)
    expect((await setup.call('POST', '/setup/steps/proje:skip', { body: {} })).status).toBe(200)
    await page.goto('/')
    // Başarı = kabuk (Hesap düğmesi) açılır.
    await expect(page.getByRole('button', { name: 'Hesap' })).toBeVisible({ timeout: 20_000 })
    const credentials = await auth.credentials()
    expect(credentials.length).toBe(1)
    writeFileSync(process.env.E2E_STATE, JSON.stringify({ credentials, storage: await context.storageState() }))
    process.env.E2E_SETUP_STAMPS = JSON.stringify(setupStamps)
  } finally {
    await browser.close()
  }
  return async () => {
    if (process.env.E2E_KEEP_LOGS) console.log(stack.logs.join(''))
    await stack.stop()
  }
}

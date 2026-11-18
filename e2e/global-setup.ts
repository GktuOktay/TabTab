import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, expect } from '@playwright/test'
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
    const auth = await addAuthenticator(context, page)
    await page.goto('/kurulum')
    await page.getByLabel('Kayıt kodu').fill(code)
    await page.getByRole('button', { name: 'Passkey kaydet' }).click()
    // Gerçek arayüz akışı: başarı = kabuk (Hesap düğmesi) açılır. API'ye düşme yolu yok; kayıt başarısızsa kurulum hata verir.
    await expect(page.getByRole('button', { name: 'Hesap' })).toBeVisible({ timeout: 20_000 })
    const credentials = await auth.credentials()
    expect(credentials.length).toBe(1)
    writeFileSync(process.env.E2E_STATE, JSON.stringify({ credentials, storage: await context.storageState() }))
  } finally {
    await browser.close()
  }
  return async () => {
    if (process.env.E2E_KEEP_LOGS) console.log(stack.logs.join(''))
    await stack.stop()
  }
}

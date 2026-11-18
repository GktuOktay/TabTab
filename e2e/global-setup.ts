import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, expect } from '@playwright/test'
import { startStack } from './support/stack.js'
import { enrollViaApi } from './support/enroll.js'
import { addAuthenticator } from './support/webauthn.js'

// Sunucu + ön yüz derlemesi + ilk passkey kaydı (enroll-code CLI → /kurulum, sanal authenticator). Kimlik bilgisi ve oturum
// dosyaya yazılır; testler yeni bağlamlarda aynı passkey'i sanal authenticator'a geri yükler.
export default async function globalSetup(): Promise<() => Promise<void>> {
  const stack = await startStack()
  process.env.E2E_ORIGIN = stack.origin
  process.env.E2E_STATE = join(stack.dir, 'state.json')
  process.env.E2E_DB = stack.dbFile

  const code = stack.cli('enroll-code').trim()
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ baseURL: stack.origin })
    const page = await context.newPage()
    const auth = await addAuthenticator(context, page)
    await page.goto('/kurulum')
    await page.getByLabel('Kayıt kodu').fill(code)
    await page.getByRole('button', { name: 'Passkey kaydet' }).click()
    // Arayüz akışı: başarı = kabuk (Hesap düğmesi) açılır; başarısızsa (bkz. support/enroll.ts) yeni kodla API yoluna düşülür.
    const uiEnroll = await page
      .getByRole('button', { name: 'Hesap' })
      .waitFor({ timeout: 8_000 })
      .then(() => true, () => false)
    if (!uiEnroll) {
      const uiError = await page.getByRole('alert').first().textContent({ timeout: 1_000 }).catch(() => null)
      process.env.E2E_UI_ENROLL_ERROR = uiError ?? 'ana ekran açılmadı'
      for (const c of await auth.credentials()) await auth.cdp.send('WebAuthn.removeCredential', { authenticatorId: auth.id, credentialId: c.credentialId })
      const r = await enrollViaApi(page, code2(stack))
      expect(r.status, r.text).toBe(200)
      await page.goto('/')
      await expect(page.getByRole('button', { name: 'Hesap' })).toBeVisible({ timeout: 20_000 })
    }
    process.env.E2E_UI_ENROLL = uiEnroll ? '1' : '0'
    const credentials = await auth.credentials()
    expect(credentials.length).toBe(1)
    writeFileSync(process.env.E2E_STATE, JSON.stringify({ credentials, storage: await context.storageState(), uiEnroll: process.env.E2E_UI_ENROLL === '1', uiEnrollError: process.env.E2E_UI_ENROLL_ERROR ?? null }))
  } finally {
    await browser.close()
  }
  return async () => {
    if (process.env.E2E_KEEP_LOGS) console.log(stack.logs.join(''))
    await stack.stop()
  }
}

/** Kayıt kodu tek kullanımlıktır; arayüz denemesi başarısız olduysa kod tüketilmemiştir (verify 422), yine de yeni kod alınır. */
function code2(stack: Awaited<ReturnType<typeof startStack>>): string {
  return stack.cli('enroll-code').trim()
}

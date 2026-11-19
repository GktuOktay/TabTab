import { expect, type Page } from '@playwright/test'

// ADR-0008: e2e süper admini (parola girişi). İlk kurulum arayüzden yapılır (loopback: kurulum kodu gerekmez).
export const ADMIN = { username: 'ceo', password: 'kirmizi-armut-12-gece' } as const

/** Sihirbazın ilk adımı: "Süper admin oluştur" formunu doldurur ve gönderir; oturum açılır. */
export async function createAdminViaUi(page: Page, creds: { username: string; password: string } = ADMIN): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Süper admin oluştur' })).toBeVisible({ timeout: 20_000 })
  await page.getByLabel('Kullanıcı adı').fill(creds.username)
  await page.getByLabel(/^Parola(?! \(tekrar\))/).fill(creds.password)
  await page.getByLabel('Parola (tekrar)').fill(creds.password)
  await page.getByRole('button', { name: 'Süper admin oluştur' }).click()
  // Oluşunca sihirbaz otomatik sıradaki (bekleyen) adıma, Ortam kontrolüne geçer.
  await expect(page.getByRole('heading', { name: 'Ortam kontrolü' })).toBeVisible({ timeout: 20_000 })
}

/** Giriş ekranından kullanıcı adı + parola ile oturum açar. */
export async function loginViaUi(page: Page, creds: { username: string; password: string } = ADMIN): Promise<void> {
  await page.goto('/giris')
  await page.getByLabel('Kullanıcı adı').fill(creds.username)
  await page.getByLabel(/^Parola(?! \(tekrar\))/).fill(creds.password)
  await page.getByRole('button', { name: 'Giriş yap' }).click()
}

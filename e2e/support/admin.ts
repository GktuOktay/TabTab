import { expect, type Page, type Response } from '@playwright/test'

// ADR-0008: e2e süper admini (parola girişi). İlk kurulum arayüzden yapılır (loopback + boş veritabanı: kurulum kodu gerekmez).
export const ADMIN = { username: 'ceo', password: 'kirmizi-armut-12-gece' } as const

/** Sihirbazın ilk adımı: "Süper admin oluştur" formunu gönderir, kurtarma anahtarı ekranını geçer; sonraki adım (yedek) açılır. */
export async function createAdminViaUi(page: Page, creds: { username: string; password: string } = ADMIN): Promise<void> {
  // Karşılama ekranı varsa "Başlayalım" ile süper admin adımına geç.
  const start = page.getByRole('button', { name: 'Başlayalım' })
  await expect(start.or(page.getByRole('heading', { name: 'Süper admin oluştur' }))).toBeVisible({ timeout: 20_000 })
  if (await start.isVisible()) await start.click()
  await expect(page.getByRole('heading', { name: 'Süper admin oluştur' })).toBeVisible({ timeout: 20_000 })
  await page.getByLabel('Kullanıcı adı').fill(creds.username)
  await page.getByLabel(/^Parola(?! \(tekrar\))/).fill(creds.password)
  await page.getByLabel('Parola (tekrar)').fill(creds.password)
  await page.getByRole('button', { name: 'Süper admin oluştur' }).click()
  // Kurtarma anahtarı yalnız bir kez gösterilir; "Devam" kutu işaretlenene dek kapalıdır.
  await expect(page.getByRole('group', { name: 'Kurtarma anahtarı' })).toBeVisible({ timeout: 20_000 })
  const next = page.getByRole('button', { name: 'Devam', exact: true })
  await expect(next).toBeDisabled()
  await page.getByRole('checkbox', { name: 'Anahtarı sakladım' }).check()
  await next.click()
  await expect(page.getByRole('heading', { name: 'Yedekleriniz nereye gider?' })).toBeVisible({ timeout: 20_000 })
}

/**
 * Giriş ekranından kullanıcı adı + parola ile oturum açar. `origin` verilirse mutlak adrese gidilir (WebKit localhost/127.0.0.1 sınaması).
 * Giriş POST yanıtını döndürür (çağıran durum kodunu sınayabilir).
 */
export async function loginViaUi(page: Page, creds: { username: string; password: string } = ADMIN, origin?: string): Promise<Response> {
  await page.goto(origin ? `${origin}/giris` : '/giris')
  await page.getByLabel('Kullanıcı adı').fill(creds.username)
  await page.getByLabel(/^Parola(?! \(tekrar\))/).fill(creds.password)
  const posted = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/auth/login')
  await page.getByRole('button', { name: 'Giriş yap' }).click()
  return posted
}

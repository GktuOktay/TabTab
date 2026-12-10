import { expect, type Page, type Response } from '@playwright/test'

// ADR-0008: e2e süper admini (parola girişi). İlk kurulum arayüzden yapılır (loopback: kurulum kodu gerekmez).
export const ADMIN = { username: 'ceo', password: 'kirmizi-armut-12-gece' } as const

/** Sihirbazın ilk adımı: "Süper admin oluştur" formunu doldurur ve gönderir; oturum açılır. */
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
  // Oluşunca aynı ekranda onay görünür ("Devam" ile yedek bilgi ekranına geçilir).
  await expect(page.getByText(/Süper admin oluşturuldu/)).toBeVisible({ timeout: 20_000 })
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

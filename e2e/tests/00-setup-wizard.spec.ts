import { test, expect } from '@playwright/test'
import { startStack, type Stack } from '../support/stack.js'
import { ADMIN, createAdminViaUi, loginViaUi } from '../support/admin.js'

// İlk kurulum sihirbazı: TAZE kurulum (kendi sunucusu + boş DB) → /baslangic yönlendirmesi → gerekli adımlar → Pano; isteğe bağlılar atlanır,
// sonra Ayarlar > "Kurulum %x" kartından sürdürülür. Ana yığın (global-setup) öteki testler için gerekli adımları API ile kapatır.
test.describe.configure({ mode: 'serial' })

let stack: Stack
test.beforeAll(async () => {
  test.setTimeout(240_000)
  stack = await startStack()
})
test.afterAll(async () => {
  await stack?.stop()
})

test('taze kurulum: sihirbaz → gerekli adımlar → Pano; isteğe bağlılar atlanır; Ayarlar\'dan sürdürülür', async ({ browser }) => {
  test.setTimeout(180_000)
  const context = await browser.newContext({ baseURL: stack.origin })
  const page = await context.newPage()
  try {
    // Süper admin oluşmadan önce durum ve ortam kimliksiz okunabilir (yalnız okuma).
    const pre = await context.request.get(`${stack.origin}/api/v1/setup`)
    expect(pre.status()).toBe(200)
    expect(await pre.json()).toMatchObject({ phase: 'pre-admin', complete: false, percent: 0 })

    await page.goto('/')
    await expect(page).toHaveURL(/\/baslangic/)
    // Adım 1: Süper admin oluştur. Admin oluşana kadar sonraki adımlar kilitli; kurulum koduna gerek yok (istek bu makineden: loopback).
    await expect(page.getByRole('heading', { name: 'Süper admin oluştur' })).toBeVisible({ timeout: 20_000 })
    const nav = page.getByRole('navigation', { name: 'Kurulum adımları' })
    await expect(nav.getByRole('button', { name: /^Ortam/ })).toBeDisabled()
    await expect(nav.getByRole('button', { name: /^Yedekleme/ })).toBeDisabled()
    await expect(page.getByLabel('Kurulum kodu')).toHaveCount(0)
    // İstemci doğrulaması: kısa parola reddedilir, sunucuya gitmez.
    await page.getByLabel('Kullanıcı adı').fill(ADMIN.username)
    await page.getByLabel(/^Parola(?! \(tekrar\))/).fill('kisa')
    await page.getByLabel('Parola (tekrar)').fill('kisa')
    await page.getByRole('button', { name: 'Süper admin oluştur' }).click()
    await expect(page.getByRole('alert')).toContainText('en az 12 karakter')
    await createAdminViaUi(page, ADMIN) // → sihirbaz Ortam kontrolüne geçer
    // Süper admin adımına dönüp onay mesajını ve isteğe bağlı CA kartını gör.
    await nav.getByRole('button', { name: /^Süper admin/ }).click()
    await expect(page.getByText(/Süper admin oluşturuldu/)).toBeVisible()

    // Telefon CA (isteğe bağlı TLS hazırlığı): QR görünür, 375px'te yatay kaydırma yok.
    await page.getByText('Telefonu hazırlayın: yerel CA kurulumu (QR)').click()
    await expect(page.getByRole('img', { name: /QR kod: .*tabtab-ca\.crt/ })).toBeVisible()
    await page.setViewportSize({ width: 375, height: 812 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.emulateMedia({ colorScheme: 'dark' })
    const darkBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
    await page.emulateMedia({ colorScheme: 'light' })
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe(darkBg)
    await page.setViewportSize({ width: 1280, height: 800 })
    // Admin ikinci kez oluşturulamaz (yalnız bir kez): API 409.
    const again = await page.request.post(`${stack.origin}/api/v1/auth/setup-admin`, { headers: { origin: stack.origin }, data: { username: 'baska', password: 'bambaska-parola-77-zeytin' } })
    expect(again.status()).toBe(409)
    await page.getByRole('button', { name: 'Sonraki adım' }).click()

    // Ortam kontrolü.
    await expect(page.getByRole('heading', { name: 'Ortam kontrolü' })).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('list', { name: 'Ortam kontrolleri' }).getByRole('listitem')).toHaveCount(6)
    await page.getByRole('button', { name: 'Kontroller tamam, devam' }).click()

    // Yedekleme: yapılandırma doğrulanır, test yedeği alınır (sahte age).
    await expect(page.getByRole('heading', { name: 'Yedekleme' })).toBeVisible()
    await expect(page.getByRole('list', { name: 'Yedekleme denetimi' })).toBeVisible()
    await page.getByRole('button', { name: 'Şimdi test yedeği al' }).click()
    await expect(page.getByText(/Test yedeği başarılı/)).toBeVisible({ timeout: 30_000 })
    await page.getByRole('button', { name: 'Devam', exact: true }).click()

    // İlk proje.
    await expect(page.getByRole('heading', { name: 'İlk proje' })).toBeVisible()
    await page.getByRole('button', { name: 'Proje oluştur' }).click()
    await page.getByLabel('Proje adı').fill('Kurulum Denemesi')
    await page.getByLabel('Kısa kod').fill('KD')
    await page.getByRole('button', { name: 'Projeyi oluştur' }).click()
    await expect(page.getByText('En az bir proje var.')).toBeVisible({ timeout: 20_000 })
    await page.getByRole('button', { name: 'Devam', exact: true }).click()

    // İsteğe bağlı adımlar atlanır.
    await expect(page.getByRole('heading', { name: 'Ajan bağlantısı' })).toBeVisible()
    expect(await page.locator('body').innerText()).not.toMatch(/tt_agent_[A-Za-z0-9]/)
    await page.getByRole('button', { name: 'Şimdilik atla' }).click()
    await expect(page.getByRole('heading', { name: 'Bildirimler' })).toBeVisible()
    await page.getByRole('button', { name: 'Şimdilik atla' }).click()
    await expect(page.getByRole('heading', { name: 'Veri aktarımı' })).toBeVisible()
    await expect(page.getByText('./stack tabtab import-bookstack /data/import/bs.json --map "Raf adı=KOD" --ceo "Adınız" --dry-run')).toBeVisible()
    await page.getByRole('button', { name: 'Şimdilik atla' }).click()
    await expect(page.getByRole('heading', { name: 'Penpot' })).toBeVisible()
    await page.getByRole('button', { name: 'Şimdilik atla' }).click()
    await expect(page.getByRole('heading', { name: 'Runner' })).toBeVisible()
    await page.getByRole('button', { name: 'Şimdilik atla' }).click()

    // Bitti → Pano.
    await expect(page.getByRole('list', { name: 'Kurulum özeti' })).toBeVisible()
    await page.getByRole('button', { name: "Pano'ya git" }).click()
    await expect(page.getByRole('button', { name: 'Hesap' })).toBeVisible({ timeout: 20_000 })
    expect(new URL(page.url()).pathname).toBe('/')

    // Bundan sonra yönlendirme yok; kimliksiz GET /setup 401 (admin oluştuktan sonra yalnız CEO).
    await page.reload()
    await expect(page.getByRole('button', { name: 'Hesap' })).toBeVisible({ timeout: 20_000 })
    expect((await (await browser.newContext()).request.get(`${stack.origin}/api/v1/setup`)).status()).toBe(401)

    // Çıkış → parola girişi: yanlış parola reddedilir, doğru parola oturum açar.
    await page.getByRole('button', { name: 'Hesap' }).click()
    await page.getByRole('menuitem', { name: /Çıkış/ }).click()
    await expect(page).toHaveURL(/\/giris/)
    await loginViaUi(page, { username: ADMIN.username, password: 'yanlis-parola-77-limon' })
    await expect(page.getByRole('alert')).toContainText('Kullanıcı adı ya da parola hatalı')
    await loginViaUi(page, ADMIN)
    await expect(page.getByRole('button', { name: 'Hesap' })).toBeVisible({ timeout: 20_000 })

    // Ayarlar > Kurulum %x: atlanan adımlar sürdürülür.
    await page.goto('/ayarlar')
    await expect(page.getByRole('heading', { name: /^Kurulum %\d+$/ })).toBeVisible()
    await page.getByRole('link', { name: 'Kuruluma devam et' }).click()
    await expect(page).toHaveURL(/\/baslangic\?s=ajan/)
    await expect(page.getByRole('heading', { name: 'Ajan bağlantısı' })).toBeVisible()
  } finally {
    await context.close()
  }
})

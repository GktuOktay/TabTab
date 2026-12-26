import { test, expect } from '../support/no-tour.js'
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
    // Karşılama → süper admin. Loopback: kurulum koduna gerek yok.
    await expect(page.getByRole('heading', { name: "TabTab'a hoş geldiniz" })).toBeVisible({ timeout: 20_000 })
    await page.getByRole('button', { name: 'Başlayalım' }).click()
    await expect(page.getByRole('heading', { name: 'Süper admin oluştur' })).toBeVisible()
    await expect(page.getByLabel('Kurulum kodu')).toHaveCount(0)
    // İstemci doğrulaması: kısa parola reddedilir, sunucuya gitmez.
    await page.getByLabel('Kullanıcı adı').fill(ADMIN.username)
    await page.getByLabel(/^Parola(?! \(tekrar\))/).fill('kisa')
    await page.getByLabel('Parola (tekrar)').fill('kisa')
    await page.getByRole('button', { name: 'Süper admin oluştur' }).click()
    await expect(page.getByRole('alert')).toContainText('en az 12 karakter')
    await createAdminViaUi(page, ADMIN)

    // Anahtar ekranına geri dönüş yok: yeniden yükleme ve admin adımı anahtarı göstermez.
    await page.goto('/baslangic?s=admin')
    await expect(page.getByText(/Süper admin oluşturuldu/)).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('group', { name: 'Kurtarma anahtarı' })).toHaveCount(0)

    // Telefon CA (isteğe bağlı TLS hazırlığı): QR görünür, 375px'te yatay kaydırma yok.
    await page.getByText('Telefonu hazırlayın: yerel CA kurulumu (QR)').click()
    await expect(page.getByRole('img', { name: /QR kod: .*tabtab-ca\.crt/ })).toBeVisible()
    await page.setViewportSize({ width: 375, height: 812 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.emulateMedia({ colorScheme: 'dark' })
    const darkBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
    await page.emulateMedia({ colorScheme: 'light' })
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe(darkBg)
    // 1280x720: sayfa kaydırılabilir (alt düğmeye ulaşılır).
    await page.setViewportSize({ width: 1280, height: 720 })
    await page.getByRole('button', { name: 'Sonraki adım', exact: true }).scrollIntoViewIfNeeded()
    // Admin ikinci kez oluşturulamaz (yalnız bir kez): API 409.
    const again = await page.request.post(`${stack.origin}/api/v1/auth/setup-admin`, { headers: { origin: stack.origin }, data: { username: 'baska', password: 'bambaska-parola-77-zeytin' } })
    expect(again.status()).toBe(409)
    await page.getByRole('button', { name: 'Sonraki adım', exact: true }).click()

    // Yedek bilgisi: nereye gittiği yazılı; test yedeği isteğe bağlı (sahte age).
    await expect(page.getByRole('heading', { name: 'Yedekleriniz nereye gider?' })).toBeVisible()
    await expect(page.getByText('/backups').first()).toBeVisible()
    await page.getByText('Ayrıntılar ve test yedeği').click()
    await expect(page.getByRole('list', { name: 'Yedekleme denetimi' })).toBeVisible()
    await page.getByRole('button', { name: 'Şimdi test yedeği al' }).click()
    await expect(page.getByText(/Test yedeği başarılı/)).toBeVisible({ timeout: 30_000 })
    await page.getByRole('button', { name: 'Anladım, devam' }).click()

    // Bitti → Sonraki adımlar (hiç proje oluşturulmadı) → Pano.
    await expect(page.getByRole('heading', { name: 'Kurulum tamam!' })).toBeVisible()
    await page.getByRole('button', { name: 'Sonraki adımlara bak' }).click()
    await expect(page.getByRole('heading', { name: 'Sonraki adımlar' })).toBeVisible()
    await expect(page.getByRole('link', { name: /Eski verileri taşı/ })).toHaveAttribute('href', '/baslangic/aktarim')
    await expect(page.getByRole('link', { name: /Penpot'u bağla/ })).toHaveAttribute('href', '/baslangic/penpot')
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
    await expect(page).toHaveURL(/\/baslangic\?s=sonraki/)
    await expect(page.getByRole('heading', { name: 'Sonraki adımlar' })).toBeVisible()
    // Veri aktarımı kendi rotasında bağımsız sihirbaz.
    await page.getByRole('link', { name: /Eski verileri taşı/ }).click()
    await expect(page).toHaveURL(/\/baslangic\/aktarim/)
    await expect(page.getByRole('heading', { name: 'Nereden taşıyoruz?' })).toBeVisible()
  } finally {
    await context.close()
  }
})

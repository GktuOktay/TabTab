import { test, expect } from '../support/no-tour.js'
import { ADMIN, createAdminViaUi } from '../support/admin.js'
import { startStack, type Stack } from '../support/stack.js'
import { addAuthenticator } from '../support/webauthn.js'

// ADR-0008: passkey İSTEĞE BAĞLI ek giriş yöntemidir. Taze kurulum (kendi sunucusu): ana yığının oturum sayaçları etkilenmez.
// Akış: parola ile süper admin → Ayarlar > Güvenlik: parola değiştirme (mevcut parola şart) → passkey ekleme (parola yeniden doğrulaması)
// → passkey ile giriş → ikinci passkey (ayrı cihaz) → yeniden adlandırma → iptal; sonuncusu da iptal edilebilir (parola kalır).
// Sanal authenticator #1 ilk passkey'i tutar; #2 (ayrı cihaz) boş başlar ve yeni passkey'i alır. Kayıt seçeneklerinin
// `excludeCredentials` listesi #1'deki kimliği içerir, bu yüzden ikinci kayıtta #1'in otomatik varlık onayı kapatılır.
test.describe.configure({ mode: 'serial' })

let stack: Stack
test.beforeAll(async () => {
  test.setTimeout(240_000)
  stack = await startStack()
})
test.afterAll(async () => {
  await stack?.stop()
})

const NEW_PASSWORD = 'yepyeni-parola-55-incir'

test('Ayarlar > Güvenlik: parola değişir, isteğe bağlı passkey eklenir/girişte kullanılır/adı değişir/iptal edilir; sonuncu da iptal edilebilir', async ({ browser }) => {
  test.setTimeout(240_000)
  const context = await browser.newContext({ baseURL: stack.origin })
  const page = await context.newPage()
  const first = await addAuthenticator(context, page)
  try {
    // Süper admin (parola), sonra sihirbazı atlayıp Ayarlar'a geç.
    await page.goto('/baslangic')
    await createAdminViaUi(page, ADMIN)
    await page.evaluate(() => localStorage.setItem('tabtab-kurulum-tamam', '1'))
    await page.goto('/ayarlar?t=guvenlik')
    await expect(page).toHaveURL(/\/ayarlar\?t=guvenlik/)
    await expect(page.getByText(/Kayıtlı passkey yok/)).toBeVisible({ timeout: 20_000 })

    // Parola değiştirme: mevcut parola şart (yanlış parola reddedilir).
    await page.getByLabel('Parolayı değiştir').getByLabel('Mevcut parola').fill('yanlis-parola-77-limon')
    await page.getByLabel('Yeni parola', { exact: true }).fill(NEW_PASSWORD)
    await page.getByLabel('Yeni parola (tekrar)').fill(NEW_PASSWORD)
    await page.getByRole('button', { name: 'Parolayı değiştir' }).click()
    await expect(page.getByText('Mevcut parola hatalı.')).toBeVisible()
    await page.getByLabel('Parolayı değiştir').getByLabel('Mevcut parola').fill(ADMIN.password)
    await page.getByRole('button', { name: 'Parolayı değiştir' }).click()
    await expect(page.getByText('Parola değiştirildi').first()).toBeVisible({ timeout: 20_000 })
    // Bildirim fare üstündeyken kapanmaz (FlagHost onMouseEnter) ve altındaki "Passkey ekle"yi örter: fareyi çek, kapanmasını bekle.
    await page.mouse.move(0, 0)
    await expect(page.locator('#flags .flag')).toHaveCount(0, { timeout: 20_000 })

    // Passkey ekle: parola yeniden doğrulaması (yanlış parola 401), sonra #1'e kayıt.
    await page.getByLabel('Ad (isteğe bağlı)').fill('Bilgisayar')
    await page.getByLabel('Parolanız').fill('yanlis-parola-77-limon')
    await page.getByRole('button', { name: 'Passkey ekle' }).click()
    await expect(page.getByRole('alert').filter({ hasText: /Kullanıcı adı ya da parola hatalı|Oturum açmanız gerekiyor/ })).toHaveCount(0) // oturum düşmedi
    await page.getByLabel('Parolanız').fill(NEW_PASSWORD)
    await page.getByRole('button', { name: 'Passkey ekle' }).click()
    const list = page.getByRole('table', { name: "Kayıtlı passkey'ler" })
    await expect(list.getByRole('row')).toHaveCount(2, { timeout: 30_000 }) // başlık + 1
    await expect(list).toContainText('Bilgisayar')
    await expect(list).toContainText('Bu cihaz (dahili)')

    // Passkey ile giriş (ek yöntem): çıkış → giriş ekranında passkey düğmesi çıkar.
    await page.getByRole('button', { name: 'Hesap CEO' }).click()
    await page.getByRole('menuitem', { name: 'Çıkış yap' }).click()
    await expect(page).toHaveURL(/\/giris/)
    await page.getByRole('button', { name: 'Passkey ile giriş yap' }).click()
    await expect(page.getByRole('button', { name: 'Hesap CEO' })).toBeVisible({ timeout: 30_000 })

    // İkinci passkey: #1 kapatılır, ayrı cihaz (#2, usb) eklenir ve yeni passkey'i alır.
    await page.goto('/ayarlar?t=guvenlik')
    await expect(list.getByRole('row')).toHaveCount(2, { timeout: 20_000 })
    await page.getByLabel('Ad (isteğe bağlı)').fill('Yedek anahtar')
    await page.getByLabel('Parolanız').fill(NEW_PASSWORD)
    let second!: Awaited<ReturnType<typeof addAuthenticator>>
    await page.route('**/api/v1/auth/register/options', async (route) => {
      await first.cdp.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId: first.id, enabled: false })
      second = await addAuthenticator(context, page, 'usb')
      await route.continue()
    })
    await page.getByRole('button', { name: 'Passkey ekle' }).click()
    await expect(list.getByRole('row')).toHaveCount(3, { timeout: 30_000 })
    await first.cdp.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId: first.id, enabled: true })
    await page.unroute('**/api/v1/auth/register/options')
    expect((await second.credentials()).length).toBe(1)
    await expect(list).toContainText('Yedek anahtar')
    await expect(list).toContainText('Güvenlik anahtarı')

    // Yeniden adlandır.
    await page.getByRole('button', { name: 'Yedek anahtar adını değiştir' }).click()
    await page.getByRole('dialog').getByLabel('Ad').fill('Telefonum')
    await page.getByRole('dialog').getByRole('button', { name: 'Kaydet' }).click()
    await expect(list).toContainText('Telefonum')
    await expect(list).not.toContainText('Yedek anahtar')

    // Sunucu tarafı: iki etkin passkey (sentinel imza satırı sayılmaz).
    const creds = (await (await page.request.get(`${stack.origin}/api/v1/credentials`)).json()) as Array<{ label: string }>
    expect(creds.map((c) => c.label).sort()).toEqual(['Bilgisayar', 'Telefonum'])

    // İptal: oturum yeter (passkey sorulmaz); sonuncusu da iptal edilebilir, parola girişi kalır.
    await page.getByRole('button', { name: 'Telefonum iptal et' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'İptal et', exact: true }).click()
    await expect(list.getByRole('row')).toHaveCount(2, { timeout: 30_000 })
    await page.getByRole('button', { name: 'Bilgisayar iptal et' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'İptal et', exact: true }).click()
    await expect(page.getByText(/Kayıtlı passkey yok/)).toBeVisible({ timeout: 30_000 })

    // Parola girişi etkilenmedi (yeni parolayla).
    await page.getByRole('button', { name: 'Hesap CEO' }).click()
    await page.getByRole('menuitem', { name: 'Çıkış yap' }).click()
    await page.getByLabel('Kullanıcı adı').fill(ADMIN.username)
    await page.getByLabel(/^Parola(?! \(tekrar\))/).fill(NEW_PASSWORD)
    await page.getByRole('button', { name: 'Giriş yap' }).click()
    await expect(page.getByRole('button', { name: 'Hesap CEO' })).toBeVisible({ timeout: 30_000 })
  } finally {
    await context.close()
  }
})

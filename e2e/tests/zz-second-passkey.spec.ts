import { test, expect } from '@playwright/test'
import { startStack, type Stack } from '../support/stack.js'
import { addAuthenticator } from '../support/webauthn.js'

// İkinci passkey: Ayarlar > Güvenlik. Taze kurulum (kendi sunucusu): ana yığının passkey/oturum sayaçları etkilenmez.
// Sanal authenticator #1 ilk passkey'i tutar; #2 (ayrı cihaz) boş başlar ve yeni passkey'i alır. Kayıt seçeneklerinin
// `excludeCredentials` listesi #1'deki kimliği içerir, bu yüzden kayıt sırasında #1'in otomatik varlık onayı kapatılır.
test.describe.configure({ mode: 'serial' })

let stack: Stack
test.beforeAll(async () => {
  test.setTimeout(240_000)
  stack = await startStack()
})
test.afterAll(async () => {
  await stack?.stop()
})

test('Ayarlar > Güvenlik: ikinci passkey eklenir, adı değişir, passkey ile iptal edilir; sonuncu iptal edilemez', async ({ browser }) => {
  test.setTimeout(180_000)
  const context = await browser.newContext({ baseURL: stack.origin })
  const page = await context.newPage()
  const first = await addAuthenticator(context, page)
  try {
    // İlk passkey: kayıt koduyla (sihirbaz sayfasından), sonra sihirbazı atlayıp Ayarlar'a geç.
    await page.goto('/baslangic')
    await page.getByRole('button', { name: 'Kontroller tamam, devam' }).click()
    await page.getByRole('textbox', { name: /Kayıt kodu/ }).fill(stack.cli('enroll-code').trim())
    await page.getByRole('button', { name: 'Passkey kaydet' }).click()
    await expect(page.getByText(/İlk passkey kayıtlı/)).toBeVisible({ timeout: 20_000 })
    // Sihirbazdaki ikinci passkey bağlantısı Ayarlar > Güvenlik'e götürür.
    await page.evaluate(() => localStorage.setItem('tabtab-kurulum-tamam', '1'))
    await page.getByRole('link', { name: /Ayarlar > Güvenlik/ }).click()
    await expect(page).toHaveURL(/\/ayarlar\?t=guvenlik/)

    const list = page.getByRole('table', { name: "Kayıtlı passkey'ler" })
    await expect(list.getByRole('row')).toHaveCount(2, { timeout: 20_000 }) // başlık + 1
    await expect(list).toContainText('Passkey 1')
    await expect(list).toContainText('Bu cihaz (dahili)')
    await expect(list).toContainText('Henüz kullanılmadı')
    // Tek passkey: iptal kapalı ve uyarı görünür.
    await expect(page.getByRole('button', { name: 'Passkey 1 iptal et' })).toBeDisabled()
    await expect(page.getByText(/Yalnız bir passkey kayıtlı/)).toBeVisible()

    await page.getByLabel('Ad (isteğe bağlı)').fill('Yedek anahtar')
    const add = page.getByRole('button', { name: 'Passkey ekle' })
    // Önce #1 ile taze onay (sign/options → get; boş bir ikinci cihaz bu aşamada olsaydı "kimlik yok" yanıtıyla isteği düşürürdü).
    // Kayıt seçenekleri gelirken ayrı cihaz (#2, usb: Chrome ortam başına tek dahili authenticator kabul eder) eklenir ve #1
    // kapatılır: aksi halde #1, excludeCredentials nedeniyle kaydı reddeder ve #2'ye sıra gelmez.
    let second!: Awaited<ReturnType<typeof addAuthenticator>>
    await page.route('**/api/v1/auth/register/options', async (route) => {
      await first.cdp.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId: first.id, enabled: false })
      second = await addAuthenticator(context, page, 'usb')
      await route.continue()
    })
    await add.click()
    await expect(list.getByRole('row')).toHaveCount(3, { timeout: 30_000 })
    await first.cdp.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId: first.id, enabled: true })
    await page.unroute('**/api/v1/auth/register/options')
    expect((await second.credentials()).length).toBe(1)
    await expect(list).toContainText('Yedek anahtar')
    await expect(list).toContainText('Güvenlik anahtarı')
    await expect(page.getByText(/Yalnız bir passkey kayıtlı/)).toHaveCount(0)

    // Yeniden adlandır.
    await page.getByRole('button', { name: 'Yedek anahtar adını değiştir' }).click()
    await page.getByRole('dialog').getByLabel('Ad').fill('Telefonum')
    await page.getByRole('dialog').getByRole('button', { name: 'Kaydet' }).click()
    await expect(list).toContainText('Telefonum')
    await expect(list).not.toContainText('Yedek anahtar')

    // Sunucu tarafı: iki etkin passkey, ad denetim kaydında.
    const creds = (await (await page.request.get(`${stack.origin}/api/v1/credentials`)).json()) as Array<{ label: string }>
    expect(creds.map((c) => c.label).sort()).toEqual(['Passkey 1', 'Telefonum'])

    // İptal: passkey onayı ister (#1 ile); sonra tek passkey kalır ve sonuncusu iptal edilemez.
    await page.getByRole('button', { name: 'Telefonum iptal et' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Passkey ile onayla ve iptal et' }).click()
    await expect(list.getByRole('row')).toHaveCount(2, { timeout: 30_000 })
    await expect(list).not.toContainText('Telefonum')
    await expect(page.getByRole('button', { name: 'Passkey 1 iptal et' })).toBeDisabled()
  } finally {
    await context.close()
  }
})

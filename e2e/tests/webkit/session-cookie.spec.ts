import type { Browser, BrowserContext, Page } from '@playwright/test'
// Başlangıç turu diyaloğu geç açılıp Hesap menüsünü kapatıyordu (CI WebKit'te AC-12 asılıyordu): no-tour ile "görüldü" işaretli.
import { test, expect } from '../../support/no-tour.js'
import { ADMIN, loginViaUi } from '../../support/admin.js'

// Spec 0010 AC-10..AC-12: WebKit, yerel http kipinde oturum çerezi. WebKit `Secure` çerezi http'de reddeder (`__Host-` ön eki dahil).
const SESSION = /^(__Host-tt_sid|tt_sid_\d+)$/

function originWithHost(hostname: string): string {
  const u = new URL(process.env.E2E_ORIGIN!)
  u.hostname = hostname
  return u.origin
}

async function freshPage(browser: Browser, origin: string): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL: origin })
  return { context, page: await context.newPage() }
}

async function sessionCookies(context: BrowserContext) {
  return (await context.cookies()).filter((c) => SESSION.test(c.name))
}

async function loginAndExpectSession(browser: Browser, origin: string) {
  const { context, page } = await freshPage(browser, origin)
  const res = await loginViaUi(page, ADMIN, origin)
  expect(res.status(), 'giriş POST durumu').toBe(200)
  const jar = await sessionCookies(context)
  expect(jar, `çerez kabı (tüm çerezler: ${JSON.stringify((await context.cookies()).map((c) => c.name))})`).toHaveLength(1)
  return { context, page, cookie: jar[0]! }
}

for (const [ac, host] of [['AC-10', 'localhost'], ['AC-11', '127.0.0.1']] as const) {
  test(`${ac}: WebKit ${host} girişi çerez kurar, yenilemede oturum sürer`, async ({ browser }) => {
    const origin = originWithHost(host)
    const { context, page, cookie } = await loginAndExpectSession(browser, origin)
    expect(cookie.name).toMatch(/^tt_sid_\d+$/)
    expect(cookie).toMatchObject({ httpOnly: true, secure: false, sameSite: 'Strict', path: '/' })
    await expect(page.getByRole('button', { name: 'Hesap' })).toBeVisible({ timeout: 20_000 })
    await page.reload()
    await expect(page.getByRole('button', { name: 'Hesap' })).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('button', { name: 'Giriş yap' })).toHaveCount(0)
    expect(page.url()).not.toContain('/giris')
    expect((await page.request.get(`${origin}/api/v1/me`)).status()).toBe(200)
    await context.close()
  })
}

test('AC-12: WebKit çıkış çerezi siler, oturum biter', async ({ browser }) => {
  const origin = originWithHost('localhost')
  const { context, page } = await loginAndExpectSession(browser, origin)
  await expect(page.getByRole('button', { name: 'Hesap' })).toBeVisible({ timeout: 20_000 })
  await page.getByRole('button', { name: 'Hesap' }).click()
  await page.getByRole('menuitem', { name: /Çıkış/ }).click()
  await expect(page).toHaveURL(/\/giris/)
  expect(await sessionCookies(context)).toHaveLength(0)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Giriş yap' })).toBeVisible()
  expect((await page.request.get(`${origin}/api/v1/me`)).status()).toBe(401)
  await context.close()
})

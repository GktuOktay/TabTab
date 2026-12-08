import type { Browser, BrowserContext, Page } from '@playwright/test'
import { test, expect } from '../../support/no-tour.js'

// Spec 0013 P3: WebKit kolu (AC-1, AC-3, AC-6a). Her vaka yeni bağlam, storageState yok.
const PASSKEY_STATUS = { adminExists: true, setupCodeRequired: false, passkeyLogin: true }

async function open(browser: Browser, o: { viewport?: { width: number; height: number }; reducedMotion?: 'reduce' | 'no-preference'; passkey?: boolean } = {}): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL: process.env.E2E_ORIGIN, viewport: o.viewport ?? { width: 1280, height: 800 }, reducedMotion: o.reducedMotion })
  const page = await context.newPage()
  if (o.passkey) await page.route('**/api/v1/auth/status', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(PASSKEY_STATUS) }))
  await page.goto('/giris')
  await expect(page.getByRole('heading', { name: 'Giriş', level: 1 })).toBeVisible({ timeout: 20_000 })
  return { context, page }
}

const box = async (page: Page, sel: string) => {
  const b = await page.locator(sel).first().boundingBox()
  if (!b) throw new Error(`kutu yok: ${sel}`)
  return b
}

async function stripOrSide(browser: Browser, width: number, side: boolean) {
  const { context, page } = await open(browser, { viewport: { width, height: 800 } })
  const art = await box(page, '.auth-art')
  const card = await box(page, '.auth-card')
  await context.close()
  if (side) expect(art.x + art.width, `${width}px yan yana`).toBeLessThanOrEqual(card.x + 0.5)
  else expect(art.y + art.height, `${width}px şerit`).toBeLessThanOrEqual(card.y + 0.5)
}

test('AC-1 (WebKit): 1280 yan yana, tek h1, çizim aria-hidden; 879 şerit, 880 yan yana', async ({ browser }) => {
  const { context, page } = await open(browser)
  const art = await box(page, '.auth-art')
  const card = await box(page, '.auth-card')
  expect(art.x + art.width).toBeLessThanOrEqual(card.x + 0.5)
  await expect(page.locator('h1')).toHaveCount(1)
  await expect(page.locator('h1')).toHaveText('Giriş')
  await expect(page.locator('.auth-art')).toHaveAttribute('aria-hidden', 'true')
  await expect(page.locator('.auth-art').locator('a,button,input,[tabindex]')).toHaveCount(0)
  await context.close()
  await stripOrSide(browser, 879, false)
  await stripOrSide(browser, 880, true)
})

test('AC-3 (WebKit): 375x667 taşma yok, çizim <=120px, Giriş yap kaydırmasız; passkey erişilebilir', async ({ browser }) => {
  for (const passkey of [false, true]) {
    const { context, page } = await open(browser, { viewport: { width: 375, height: 667 }, passkey })
    const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }))
    expect(m.sw, `passkey=${passkey} scrollWidth`).toBeLessThanOrEqual(m.iw)
    expect((await box(page, '.auth-art')).height).toBeLessThanOrEqual(120)
    const submit = page.getByRole('button', { name: 'Giriş yap', exact: true })
    await expect(submit).toBeVisible()
    if (!passkey) {
      const b = await submit.boundingBox()
      expect(b!.y + b!.height, 'Giriş yap alt kenarı').toBeLessThanOrEqual(667)
    } else {
      const pk = page.getByRole('button', { name: 'Passkey ile giriş yap' })
      await expect(pk).toBeVisible()
      await pk.scrollIntoViewIfNeeded()
      const b = await pk.boundingBox()
      expect(b!.x).toBeGreaterThanOrEqual(0)
      expect(b!.x + b!.width).toBeLessThanOrEqual(375)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    }
    await context.close()
  }
})

test('AC-6a (WebKit): depo boş + OS reduce: sonsuz/çizim/kart animasyonu yok, opacity 1', async ({ browser }) => {
  const { context, page } = await open(browser, { reducedMotion: 'reduce' })
  await page.waitForTimeout(300)
  const r = await page.evaluate(() => {
    const running = (a: Animation) => a.playState === 'running' || a.pending
    const inf = document.querySelector('.auth-page')!.getAnimations({ subtree: true }).filter(running).filter((a) => a.effect!.getComputedTiming().iterations === Infinity && !(a.effect as KeyframeEffect).target?.closest('.spin'))
    const scoped = ['.auth-card', '.auth-error', '.auth-art', '.auth-art *'].flatMap((q) => Array.from(document.querySelectorAll(q))).flatMap((e) => e.getAnimations().filter(running))
    const s = (q: string) => getComputedStyle(document.querySelector(q)!).opacity
    return { inf: inf.length, scoped: scoped.length, card: s('.auth-card'), svg: s('.auth-art svg'), motion: document.documentElement.getAttribute('data-motion') }
  })
  expect(r.inf, `sonsuz animasyon (data-motion=${r.motion})`).toBe(0)
  expect(r.scoped).toBe(0)
  expect(r.card).toBe('1')
  expect(r.svg).toBe('1')
  await context.close()
})

import type { Browser, BrowserContext, Page } from '@playwright/test'
import { test, expect } from '../../support/no-tour.js'

// Spec 0017 P2: WebKit kolu (AC-1, AC-2, AC-7, AC-8a). Her vaka yeni bağlam, storageState yok. Auth durumu route-mock.
const RGB_PANEL = { light: 'rgb(12, 35, 72)', dark: 'rgb(10, 24, 48)' } as const

async function open(browser: Browser, o: { viewport?: { width: number; height: number }; reducedMotion?: 'reduce' | 'no-preference'; colorScheme?: 'light' | 'dark'; passkey?: boolean; store?: Record<string, string> } = {}): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL: process.env.E2E_ORIGIN, viewport: o.viewport ?? { width: 1280, height: 800 }, reducedMotion: o.reducedMotion, colorScheme: o.colorScheme })
  if (o.store) await context.addInitScript((s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v) }, o.store)
  const page = await context.newPage()
  const status = { adminExists: true, setupCodeRequired: false, passkeyLogin: o.passkey ?? false }
  await page.route('**/api/v1/auth/status', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(status) }))
  await page.goto('/giris')
  await expect(page.getByRole('heading', { name: 'Giriş', level: 1 })).toBeVisible({ timeout: 20_000 })
  return { context, page }
}

const box = async (page: Page, sel: string) => {
  const b = await page.locator(sel).first().boundingBox()
  if (!b) throw new Error(`kutu yok: ${sel}`)
  return b
}

const overflow = (page: Page) => page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }))

test('AC-1 (WebKit): 1280 iki sütun, panel zemini --panel-bg, form sağda; 899 panel gizli, 900 iki sütun, taşma yok', async ({ browser }) => {
  for (const scheme of ['light', 'dark'] as const) {
    const { context, page } = await open(browser, { colorScheme: scheme, store: { 'tabtab-tema': scheme } })
    const panel = await box(page, '.auth-panel')
    const card = await box(page, '.auth-card')
    expect(card.x, `${scheme} form sağda`).toBeGreaterThanOrEqual(panel.x + panel.width - 0.5)
    expect(await page.locator('.auth-panel').evaluate((e) => getComputedStyle(e).backgroundColor)).toBe(RGB_PANEL[scheme])
    const m = await overflow(page)
    expect(m.sw).toBeLessThanOrEqual(m.iw)
    await expect(page.locator('.auth-side-logo')).toBeHidden()
    await context.close()
  }
  const narrow = await open(browser, { viewport: { width: 899, height: 800 } })
  await expect(narrow.page.locator('.auth-panel')).toBeHidden()
  await narrow.context.close()
  const wide = await open(browser, { viewport: { width: 900, height: 800 } })
  await expect(wide.page.locator('.auth-panel')).toBeVisible()
  const draw = await box(wide.page, '.lp-draw')
  expect((draw.width / 480) * 12, '12 birim yazı').toBeGreaterThanOrEqual(10.5)
  const m = await overflow(wide.page)
  expect(m.sw).toBeLessThanOrEqual(m.iw)
  await wide.context.close()
})

test('AC-2 (WebKit): 375x667 panel yok, yan logo h1 üstünde, taşma yok, Giriş yap ve passkey görünüm alanında', async ({ browser }) => {
  const { context, page } = await open(browser, { viewport: { width: 375, height: 667 }, passkey: true })
  await expect(page.locator('.auth-panel')).toBeHidden()
  await expect(page.locator('.auth-side-logo')).toBeVisible()
  const logo = await box(page, '.auth-side-logo')
  const h1 = await box(page, 'h1')
  expect(logo.y + logo.height).toBeLessThanOrEqual(h1.y)
  const m = await overflow(page)
  expect(m.sw).toBeLessThanOrEqual(m.iw)
  for (const name of ['Giriş yap', 'Passkey ile giriş yap']) {
    const b = await page.getByRole('button', { name, exact: true }).boundingBox()
    expect(b, name).not.toBeNull()
    expect(b!.x).toBeGreaterThanOrEqual(0)
    expect(b!.x + b!.width).toBeLessThanOrEqual(375)
    expect(b!.y + b!.height, `${name} alt`).toBeLessThanOrEqual(667)
  }
  await context.close()
})

test('AC-7 (WebKit): varsayılan hareket: >= 12 sonlu, son bitiş <= 4.3 s, tek sonsuz (imleç), bitişte tam çizim', async ({ browser }) => {
  const { context, page } = await open(browser, { reducedMotion: 'no-preference', store: { 'tabtab-hareket': 'full' } })
  const s = await page.evaluate(() => {
    const list = document.querySelector('.auth-panel')!.getAnimations({ subtree: true })
    const fin = list.filter((a) => a.effect!.getComputedTiming().iterations !== Infinity).map((a) => Number(a.effect!.getComputedTiming().endTime))
    return { n: fin.length, max: Math.max(0, ...fin) }
  })
  expect(s.n).toBeGreaterThanOrEqual(12)
  expect(s.max).toBeLessThanOrEqual(4300)
  await page.waitForFunction(() => document.querySelector('.auth-panel')!.getAnimations({ subtree: true }).every((a) => a.effect!.getComputedTiming().iterations === Infinity || a.playState === 'finished'), undefined, { timeout: 5_500 })
  const end = await page.evaluate(() => ({
    inf: document.querySelector('.auth-panel')!.getAnimations({ subtree: true }).filter((a) => a.effect!.getComputedTiming().iterations === Infinity).map((a) => (a.effect as KeyframeEffect).target?.getAttribute('class') ?? ''),
    paths: Array.from(document.querySelectorAll('.auth-panel path.lp-a-draw')).map((e) => getComputedStyle(e).strokeDashoffset),
    pitch: getComputedStyle(document.querySelector('.lp-pitch')!).opacity,
  }))
  expect(end.inf).toHaveLength(1)
  expect(end.inf[0]).toContain('lp-caret')
  for (const d of end.paths) expect(parseFloat(d)).toBe(0)
  expect(end.pitch).toBe('1')
  await context.close()
})

test('AC-8a (WebKit): depo boş + OS reduce: panelde çalışan animasyon 0, imleç opak, kart ve çizim opak', async ({ browser }) => {
  const { context, page } = await open(browser, { reducedMotion: 'reduce' })
  await page.waitForTimeout(400)
  const r = await page.evaluate(() => {
    const running = (a: Animation) => a.playState === 'running' || a.pending
    const s = (q: string) => getComputedStyle(document.querySelector(q)!).opacity
    return { panel: document.querySelector('.auth-panel')!.getAnimations({ subtree: true }).filter(running).length, card: document.querySelector('.auth-card')!.getAnimations({ subtree: true }).filter(running).length, caret: s('.lp-caret'), pitch: s('.lp-pitch'), svg: s('.lp-draw'), cardOpacity: s('.auth-card') }
  })
  expect(r.panel).toBe(0)
  expect(r.card).toBe(0)
  expect([r.caret, r.pitch, r.svg, r.cardOpacity]).toEqual(['1', '1', '1', '1'])
  await context.close()
})

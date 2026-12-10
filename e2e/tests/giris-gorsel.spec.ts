import type { Browser, BrowserContext, Page } from '@playwright/test'
import { test, expect } from '../support/no-tour.js'

// Spec 0013 P3: giriş ekranı görsel yenileme e2e (AC-1,3,4,5,6,7,9,11,12a,14). Her vaka yeni bağlam, storageState yok (kimliksiz /giris).
const MOTION_KEY = 'tabtab-hareket'
const THEME_KEY = 'tabtab-tema'
const PASSKEY_STATUS = { adminExists: true, setupCodeRequired: false, passkeyLogin: true }
const PROBLEM = { type: 'about:blank', title: 'Yetkisiz', status: 401, code: 'unauthenticated' }

interface Opts {
  viewport?: { width: number; height: number }
  reducedMotion?: 'reduce' | 'no-preference'
  colorScheme?: 'light' | 'dark'
  store?: Record<string, string>
  passkey?: boolean
}

async function open(browser: Browser, o: Opts = {}): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL: process.env.E2E_ORIGIN, viewport: o.viewport ?? { width: 1280, height: 800 }, reducedMotion: o.reducedMotion, colorScheme: o.colorScheme })
  if (o.store) await context.addInitScript((s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v) }, o.store)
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

async function layoutAt(browser: Browser, width: number) {
  const { context, page } = await open(browser, { viewport: { width, height: 800 } })
  const art = await box(page, '.auth-art')
  const card = await box(page, '.auth-card')
  await context.close()
  return { art, card }
}

async function stripOrSide(browser: Browser, width: number, side: boolean) {
  const { art, card } = await layoutAt(browser, width)
  if (side) expect(art.x + art.width, `${width}px yan yana`).toBeLessThanOrEqual(card.x + 0.5)
  else expect(art.y + art.height, `${width}px şerit`).toBeLessThanOrEqual(card.y + 0.5)
}

test('AC-1: 1280 yan yana, tek h1, çizim aria-hidden ve etkileşimsiz; 879 şerit, 880 yan yana', async ({ browser }) => {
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

test('AC-3: 375x667 taşma yok, çizim <=120px, Giriş yap kaydırmasız görünür; passkey açıkken erişilebilir', async ({ browser }) => {
  for (const passkey of [false, true]) {
    const { context, page } = await open(browser, { viewport: { width: 375, height: 667 }, passkey })
    const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, bw: document.body.scrollWidth }))
    expect(m.sw, `passkey=${passkey} scrollWidth`).toBeLessThanOrEqual(m.iw)
    expect(m.bw).toBeLessThanOrEqual(m.iw)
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
      const w = await page.evaluate(() => document.documentElement.scrollWidth)
      expect(w).toBeLessThanOrEqual(375)
    }
    await context.close()
  }
})

test('AC-4: varsayılan hareket: giriş animasyonu çalışır, <=800 ms, bitince opak/dönüşümsüz, sonsuz döngü var', async ({ browser }) => {
  const { context, page } = await open(browser, { reducedMotion: 'no-preference', store: { [MOTION_KEY]: 'full' } })
  const early = await page.evaluate(() => document.querySelector('.auth-enter .auth-card')!.getAnimations().filter((a) => a.playState === 'running' || a.pending).length)
  expect(early, 'çalışan kart animasyonu').toBeGreaterThanOrEqual(1)
  const info = await page.evaluate(() => {
    const els = [document.querySelector(".auth-card")!, ...Array.from(document.querySelectorAll(".auth-art *"))]
    const fin: number[] = []
    let inf = 0
    for (const el of els) {
      for (const a of el.getAnimations()) {
        const t = a.effect!.getComputedTiming()
        if (t.iterations === Infinity) inf++
        else fin.push(Number(t.delay) + Number(t.duration) * Number(t.iterations))
      }
    }
    return { max: Math.max(0, ...fin), n: fin.length, inf }
  })
  expect(info.n).toBeGreaterThan(0)
  expect(info.max, 'sonlu giriş toplamı').toBeLessThanOrEqual(800)
  expect(info.inf, 'sonsuz döngü').toBeGreaterThanOrEqual(1)
  await page.waitForFunction(() => document.querySelectorAll('.auth-card, .auth-art *').length > 0 && Array.from(document.querySelectorAll('.auth-card, .auth-art *')).every((el) => el.getAnimations().every((a) => a.effect!.getComputedTiming().iterations === Infinity || a.playState === 'finished')), undefined, { timeout: 5_000 })
  const end = await page.evaluate(() => {
    const s = (q: string) => getComputedStyle(document.querySelector(q)!)
    return { co: s('.auth-card').opacity, ct: s('.auth-card').transform, so: s('.auth-art svg').opacity, st: s('.auth-art svg').transform }
  })
  expect(end.co).toBe('1')
  expect(end.so).toBe('1')
  for (const t of [end.ct, end.st]) expect(['none', 'matrix(1, 0, 0, 1, 0, 0)']).toContain(t)
  await context.close()
})

test('AC-5: hover geçişi, odak halkası, hata uyarısı animasyonu', async ({ browser }) => {
  const { context, page } = await open(browser, { reducedMotion: 'no-preference', store: { [MOTION_KEY]: 'full' } })
  await page.waitForTimeout(1000)
  const btn = page.locator('.btn.primary, .btn.btn-primary').first()
  const rest = await btn.evaluate((e) => getComputedStyle(e).backgroundColor)
  await btn.hover()
  await expect.poll(() => page.evaluate(() => document.getAnimations().some((a) => a instanceof CSSTransition && ['background-color', 'background', 'box-shadow'].includes((a as CSSTransition).transitionProperty))), { message: 'CSSTransition' }).toBe(true)
  await expect.poll(() => btn.evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe(rest)
  await page.mouse.move(0, 0)
  const wrap = page.locator('.input').first()
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.waitForTimeout(400)
  const off = await wrap.evaluate((e) => getComputedStyle(e).boxShadow)
  await page.getByLabel('Kullanıcı adı').focus()
  await expect.poll(() => wrap.evaluate((e) => getComputedStyle(e).boxShadow)).not.toBe(off)
  await page.route('**/api/v1/auth/login', (r) => r.fulfill({ status: 401, contentType: 'application/problem+json', body: JSON.stringify(PROBLEM) }))
  await page.getByLabel('Kullanıcı adı').fill('x')
  await page.getByLabel(/^Parola/).fill('yanlis-parola-1')
  await page.getByRole('button', { name: 'Giriş yap', exact: true }).click()
  const alert = page.getByRole('alert')
  await expect(alert).toBeVisible()
  await expect(alert).toHaveText('Oturum açmanız gerekiyor.')
  const names = await alert.evaluate((e) => e.getAnimations().map((a) => (a instanceof CSSAnimation ? a.animationName : '')))
  expect(names).toContain('auth-error-in')
  await context.close()
})

const MATRIX: Array<{ ad: string; opts: Opts; calm: boolean }> = [
  { ad: '(a) depo boş + OS reduce', opts: { reducedMotion: 'reduce' }, calm: true },
  { ad: '(b) depo reduced + OS no-preference', opts: { reducedMotion: 'no-preference', store: { [MOTION_KEY]: 'reduced' } }, calm: true },
  { ad: '(c) depo off', opts: { reducedMotion: 'no-preference', store: { [MOTION_KEY]: 'off' } }, calm: true },
  { ad: '(d) depo full + OS reduce', opts: { reducedMotion: 'reduce', store: { [MOTION_KEY]: 'full' } }, calm: false },
]
for (const m of MATRIX) {
  test(`AC-6 ${m.ad}`, async ({ browser }) => {
    const { context, page } = await open(browser, m.opts)
    await page.waitForTimeout(300)
    const r = await page.evaluate(() => {
      const running = (a: Animation) => a.playState === 'running' || a.pending
      const page = document.querySelector('.auth-page')!
      const all = page.getAnimations({ subtree: true }).filter(running)
      const inf = all.filter((a) => a.effect!.getComputedTiming().iterations === Infinity && !(a.effect as KeyframeEffect).target?.closest('.spin'))
      const scoped = ['.auth-card', '.auth-error', '.auth-art', '.auth-art *'].flatMap((q) => Array.from(document.querySelectorAll(q))).flatMap((e) => e.getAnimations().filter(running))
      const s = (q: string) => getComputedStyle(document.querySelector(q)!).opacity
      return { inf: inf.length, scoped: scoped.length, card: s('.auth-card'), svg: s('.auth-art svg'), motion: document.documentElement.getAttribute('data-motion') }
    })
    if (m.calm) {
      expect(r.inf, `sonsuz animasyon (data-motion=${r.motion})`).toBe(0)
      expect(r.scoped, 'çizim/kart/hata animasyonu').toBe(0)
      expect(r.card).toBe('1')
      expect(r.svg).toBe('1')
    } else {
      expect(r.inf, 'sonsuz döngü').toBeGreaterThanOrEqual(1)
      expect(r.scoped, 'giriş/döngü').toBeGreaterThanOrEqual(1)
    }
    await context.close()
  })
}

test('AC-7: parola göster/gizle gerçek tarayıcıda; yenilemede ve gönderimde gizli', async ({ browser }) => {
  const { context, page } = await open(browser)
  const pw = page.getByLabel(/^Parola/)
  await expect(pw).toHaveAttribute('type', 'password')
  await expect(pw).toHaveAttribute('autocomplete', 'current-password')
  await expect(page.getByLabel('Kullanıcı adı')).toHaveAttribute('autocomplete', 'username')
  const toggle = page.getByRole('button', { name: 'Karakterleri göster' })
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await pw.fill('gizli-parola-9')
  await toggle.click()
  await expect(pw).toHaveAttribute('type', 'text')
  await expect(pw).toHaveValue('gizli-parola-9')
  await expect(page.getByRole('button', { name: 'Karakterleri göster' })).toHaveAttribute('aria-pressed', 'true')
  await toggle.click()
  await expect(pw).toHaveAttribute('type', 'password')
  await toggle.click()
  await expect(pw).toHaveAttribute('type', 'text')
  await page.reload()
  await expect(page.getByLabel(/^Parola/)).toHaveAttribute('type', 'password')
  await page.getByLabel('Kullanıcı adı').fill('x')
  await page.getByLabel(/^Parola/).fill('yanlis-parola-1')
  await page.getByRole('button', { name: 'Karakterleri göster' }).click()
  await expect(page.getByLabel(/^Parola/)).toHaveAttribute('type', 'text')
  await page.route('**/api/v1/auth/login', (r) => r.fulfill({ status: 401, contentType: 'application/problem+json', body: JSON.stringify(PROBLEM) }))
  await page.getByRole('button', { name: 'Giriş yap', exact: true }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByLabel(/^Parola/)).toHaveAttribute('type', 'password')
  await context.close()
})

test('AC-9: sekme sırası ve odak göstergeleri', async ({ browser }) => {
  const { context, page } = await open(browser)
  const wrap = page.locator('.input').first()
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.waitForTimeout(400)
  const off = await wrap.evaluate((e) => getComputedStyle(e).boxShadow)
  await page.getByLabel('Kullanıcı adı').focus()
  await expect.poll(() => wrap.evaluate((e) => getComputedStyle(e).boxShadow)).not.toBe(off)
  await page.keyboard.press('Tab')
  await expect(page.getByLabel(/^Parola/)).toBeFocused()
  const pwWrap = page.locator('.input').nth(1)
  await expect.poll(() => pwWrap.evaluate((e) => getComputedStyle(e).boxShadow)).not.toBe(off)
  const order: Array<[string, () => ReturnType<Page['getByRole']>]> = [
    ['Karakterleri göster', () => page.getByRole('button', { name: 'Karakterleri göster' })],
    ['Giriş yap', () => page.getByRole('button', { name: 'Giriş yap', exact: true })],
    ['Parolamı unuttum', () => page.getByRole('link', { name: 'Parolamı unuttum' })],
    ['Kurulum', () => page.getByRole('link', { name: 'Kurulum' })],
  ]
  for (const [ad, get] of order) {
    await page.keyboard.press('Tab')
    await expect(get(), ad).toBeFocused()
    const ow = await get().evaluate((e) => parseFloat(getComputedStyle(e).outlineWidth) || 0)
    const os = await get().evaluate((e) => getComputedStyle(e).outlineStyle)
    expect(ow, `${ad} outline genişliği`).toBeGreaterThan(0)
    expect(os, `${ad} outline stili`).not.toBe('none')
  }
  await context.close()
})

test('AC-9b: passkey açıkken sıra Giriş yap -> Passkey -> Parolamı unuttum', async ({ browser }) => {
  const { context, page } = await open(browser, { passkey: true })
  await page.getByRole('button', { name: 'Giriş yap', exact: true }).focus()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Passkey ile giriş yap' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'Parolamı unuttum' })).toBeFocused()
  await context.close()
})

test('AC-11: /giris yüklemesinde görsel isteği yok; font yalnız uygulama Inter', async ({ browser }) => {
  const context = await browser.newContext({ baseURL: process.env.E2E_ORIGIN })
  const page = await context.newPage()
  const images: string[] = []
  const fonts: string[] = []
  page.on('request', (r) => {
    if (r.resourceType() === 'image') images.push(r.url())
    if (r.resourceType() === 'font') fonts.push(r.url())
  })
  await page.goto('/giris')
  await expect(page.getByRole('heading', { name: 'Giriş', level: 1 })).toBeVisible({ timeout: 20_000 })
  await page.waitForLoadState('networkidle')
  expect(images).toEqual([])
  // Gerçek dosya adları (probe): inter-latin-400-normal-<hash>.woff2, inter-latin-ext-500-normal-<hash>.woff2 vb.
  const interFont = /\/assets\/inter-latin(-ext)?-\d{3}-normal[^/]*\.woff2$/
  expect(fonts.filter((u) => !interFont.test(u))).toEqual([])
  await context.close()
})

test('AC-12a: açık/koyu temada panel arka planı farklı; data-theme=light koyu OS\'i yener', async ({ browser }) => {
  const bg = async (o: Opts) => {
    const { context, page } = await open(browser, o)
    const v = await page.locator('.auth-card').evaluate((e) => getComputedStyle(e).backgroundColor)
    await context.close()
    return v
  }
  const light = await bg({ colorScheme: 'light' })
  const dark = await bg({ colorScheme: 'dark' })
  const forced = await bg({ colorScheme: 'dark', store: { [THEME_KEY]: 'light' } })
  expect(dark).not.toBe(light)
  expect(forced).toBe(light)
})

for (const reduce of [false, true]) {
  test(`AC-14: bekleyen girişte gösterge ve Bekleniyor...${reduce ? ' (OS reduce)' : ''}; bitince tek Giriş yap`, async ({ browser }) => {
    const { context, page } = await open(browser, { reducedMotion: reduce ? 'reduce' : 'no-preference' })
    await page.route('**/api/v1/auth/login', async (r) => {
      await new Promise((ok) => setTimeout(ok, 1500))
      await r.fulfill({ status: 401, contentType: 'application/problem+json', body: JSON.stringify(PROBLEM) })
    })
    await page.getByLabel('Kullanıcı adı').fill('x')
    await page.getByLabel(/^Parola/).fill('yanlis-parola-1')
    await page.getByRole('button', { name: 'Giriş yap', exact: true }).click()
    const busy = page.getByRole('button', { name: 'Bekleniyor...' })
    await expect(busy).toBeVisible()
    await expect(busy).toHaveAttribute('aria-busy', 'true')
    await expect(busy).toBeDisabled()
    const spin = busy.locator('.spin')
    await expect(spin).toBeVisible()
    await expect(spin).toHaveAttribute('aria-hidden', 'true')
    await expect(page.getByRole('alert')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByRole('button', { name: 'Giriş yap', exact: true })).toHaveCount(1)
    await expect(page.getByRole('button', { name: 'Giriş yap', exact: true })).toBeEnabled()
    await expect(page.locator('.btn .spin')).toHaveCount(0)
    await context.close()
  })
}

// Spec 0014 AC-10 (G-8): bekleyen birincil düğmenin hesaplanmış renk/zemin çifti (alfa, üstündeki zeminle opak hâle çevrilir) >= 4.5:1.
for (const scheme of ['light', 'dark'] as const) {
  test(`AC-10: bekleyen birincil düğme kontrastı >= 4.5:1 (${scheme})`, async ({ browser }) => {
    const { context, page } = await open(browser, { colorScheme: scheme })
    await page.route('**/api/v1/auth/login', async (r) => {
      await new Promise((ok) => setTimeout(ok, 4000))
      await r.fulfill({ status: 401, contentType: 'application/problem+json', body: JSON.stringify(PROBLEM) })
    })
    await page.getByLabel('Kullanıcı adı').fill('x')
    await page.getByLabel(/^Parola/).fill('yanlis-parola-1')
    await page.getByRole('button', { name: 'Giriş yap', exact: true }).click()
    const busy = page.getByRole('button', { name: 'Bekleniyor...' })
    await expect(busy).toBeVisible()
    await page.waitForTimeout(400) // geçiş (transition) bitsin
    const r = await busy.evaluate((el) => {
      type RGBA = [number, number, number, number]
      const parse = (c: string): RGBA => {
        const m = /rgba?\(([^)]+)\)/.exec(c)
        if (!m) return [0, 0, 0, 0]
        const p = m[1]!.split(/[\s,/]+/).filter(Boolean).map(Number)
        return [p[0]!, p[1]!, p[2]!, p[3] ?? 1]
      }
      const over = (top: RGBA, base: RGBA): RGBA => {
        const a = top[3] + base[3] * (1 - top[3])
        if (a === 0) return [0, 0, 0, 0]
        return [0, 1, 2].map((i) => (top[i]! * top[3] + base[i]! * base[3] * (1 - top[3])) / a).concat(a) as RGBA
      }
      // Arka plan: elemanın zemini, üstüne atalardan opak zemin bulunana kadar.
      let bg = parse(getComputedStyle(el).backgroundColor)
      for (let p = el.parentElement; p && bg[3] < 1; p = p.parentElement) bg = over(bg, parse(getComputedStyle(p).backgroundColor))
      if (bg[3] < 1) bg = over(bg, [255, 255, 255, 1])
      const fg = over(parse(getComputedStyle(el).color), bg)
      const lum = (c: RGBA) => {
        const [r, g, b] = [c[0], c[1], c[2]].map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
      }
      const [hi, lo] = [lum(fg), lum(bg)].sort((x, y) => y - x)
      return { ratio: (hi! + 0.05) / (lo! + 0.05), fg: getComputedStyle(el).color, bg: getComputedStyle(el).backgroundColor, opacity: getComputedStyle(el).opacity }
    })
    expect(r.ratio, JSON.stringify(r)).toBeGreaterThanOrEqual(4.5)
    await context.close()
  })
}

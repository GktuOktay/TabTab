import type { Browser, BrowserContext, Page } from '@playwright/test'
import { test, expect } from '../support/no-tour.js'

// Spec 0017 P2: giriş ekranı sekme basamaklı çizgi panel e2e, Chromium kolu (AC-1,2,3,4,7,8,9,14). Her vaka yeni bağlam, storageState yok (kimliksiz /giris).
// Auth durumu route-mock: adminExists true, passkeyLogin açık/kapalı. Eski giris-gorsel.spec.ts yerine geçer.
const MOTION_KEY = 'tabtab-hareket'
const THEME_KEY = 'tabtab-tema'
const PROBLEM = { type: 'about:blank', title: 'Yetkisiz', status: 401, code: 'unauthenticated' }
const PANEL_LABEL = 'Dört adım (soru, karar, spec, iş) sırayla ilerler; iş ancak spec imzalanınca başlar.'
const RGB_PANEL = { light: 'rgb(12, 35, 72)', dark: 'rgb(10, 24, 48)' } as const

interface Opts {
  viewport?: { width: number; height: number }
  reducedMotion?: 'reduce' | 'no-preference'
  colorScheme?: 'light' | 'dark'
  store?: Record<string, string>
  passkey?: boolean
}

interface Counter { __csp: number }

async function open(browser: Browser, o: Opts = {}): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL: process.env.E2E_ORIGIN, viewport: o.viewport ?? { width: 1280, height: 800 }, reducedMotion: o.reducedMotion, colorScheme: o.colorScheme })
  await context.addInitScript(() => {
    const w = window as unknown as Counter
    w.__csp = 0
    document.addEventListener('securitypolicyviolation', () => { w.__csp++ })
  })
  const store = { ...(o.colorScheme ? { [THEME_KEY]: o.colorScheme } : {}), ...o.store }
  await context.addInitScript((s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v) }, store)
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

for (const scheme of ['light', 'dark'] as const) {
  test(`AC-1: 1280x800 ${scheme}: iki sütun, panel zemini --panel-bg, form panelin sağında, yatay taşma yok`, async ({ browser }) => {
    const { context, page } = await open(browser, { colorScheme: scheme })
    const panel = await box(page, '.auth-panel')
    const card = await box(page, '.auth-card')
    expect(card.x, 'form panelin sağında').toBeGreaterThanOrEqual(panel.x + panel.width - 0.5)
    expect(panel.width).toBeGreaterThan(card.width)
    expect(await page.locator('.auth-panel').evaluate((e) => getComputedStyle(e).backgroundColor)).toBe(RGB_PANEL[scheme])
    const m = await overflow(page)
    expect(m.sw).toBeLessThanOrEqual(m.iw)
    await expect(page.locator('.auth-side-logo')).toBeHidden()
    await context.close()
  })
}

test('AC-1: 899 px panel gizli, 900 px iki sütun; 900 px yazı ölçeği >= 10.5 px, 900 ve 1280 taşma yok', async ({ browser }) => {
  const narrow = await open(browser, { viewport: { width: 899, height: 800 } })
  await expect(narrow.page.locator('.auth-panel')).toBeHidden()
  await expect(narrow.page.locator('.auth-side-logo')).toBeVisible()
  await narrow.context.close()

  for (const width of [900, 1280]) {
    const { context, page } = await open(browser, { viewport: { width, height: 800 } })
    await expect(page.locator('.auth-panel'), `${width}px panel`).toBeVisible()
    const panel = await box(page, '.auth-panel')
    const card = await box(page, '.auth-card')
    expect(card.x, `${width}px form sağda`).toBeGreaterThanOrEqual(panel.x + panel.width - 0.5)
    const m = await overflow(page)
    expect(m.sw, `${width}px scrollWidth`).toBeLessThanOrEqual(m.iw)
    await expect(page.locator('.auth-side-logo'), `${width}px yan logo`).toBeHidden()
    if (width === 900) {
      const draw = await box(page, '.lp-draw')
      expect((draw.width / 480) * 12, '12 birim yazı').toBeGreaterThanOrEqual(10.5)
    }
    await context.close()
  }
})

for (const vp of [{ width: 375, height: 667 }, { width: 360, height: 640 }]) {
  test(`AC-2: ${vp.width}x${vp.height}: panel yok, yan logo h1 üstünde, taşma yok, düğmeler görünüm alanında`, async ({ browser }) => {
    const { context, page } = await open(browser, { viewport: vp, passkey: true })
    await expect(page.locator('.auth-panel')).toBeHidden()
    await expect(page.getByRole('img', { name: PANEL_LABEL })).toHaveCount(0)
    expect(await page.locator('.auth-panel').ariaSnapshot()).toBe('')
    await expect(page.locator('.auth-side-logo')).toBeVisible()
    const logo = await box(page, '.auth-side-logo')
    const h1 = await box(page, 'h1')
    expect(logo.y + logo.height, 'logo h1 üstünde').toBeLessThanOrEqual(h1.y)
    const m = await overflow(page)
    expect(m.sw).toBeLessThanOrEqual(m.iw)
    for (const name of ['Giriş yap', 'Passkey ile giriş yap']) {
      const b = await page.getByRole('button', { name, exact: true }).boundingBox()
      expect(b, name).not.toBeNull()
      expect(b!.x, `${name} sol`).toBeGreaterThanOrEqual(0)
      expect(b!.x + b!.width, `${name} sağ`).toBeLessThanOrEqual(vp.width)
      expect(b!.y + b!.height, `${name} alt`).toBeLessThanOrEqual(vp.height)
    }
    await context.close()
  })
}

test('AC-3: panel aria-hidden değil; tek h1, panelde başlık yok; çizim tek role=img; panelde etkileşimli öğe yok; görünür TabTab 1', async ({ browser }) => {
  const { context, page } = await open(browser, { passkey: true })
  const hidden = await page.locator('.auth-panel').evaluate((e) => e.closest('[aria-hidden="true"]') !== null)
  expect(hidden, 'panel veya atası aria-hidden').toBe(false)
  await expect(page.locator('h1')).toHaveCount(1)
  await expect(page.locator('.auth-panel h1, .auth-panel h2, .auth-panel h3, .auth-panel h4, .auth-panel [role=heading]')).toHaveCount(0)
  const imgs = page.locator('.auth-panel [role=img]')
  await expect(imgs).toHaveCount(1)
  await expect(imgs).toHaveAttribute('aria-label', PANEL_LABEL)
  const snap = await page.locator('.auth-panel').ariaSnapshot()
  expect(snap.split(PANEL_LABEL).length - 1, snap).toBe(1)
  // role=img çocukları sunumsaldır: ariaSnapshot metni img satırında satır içi verir, adım metni kendi düğümü (`- text:`/`- paragraph:`) olmaz.
  const lines = snap.split('\n').map((l) => l.trim())
  for (const t of ['Soru', 'Ajan sorar.', 'Karar', 'Siz karar verirsiniz.', 'Spec', 'Siz imzalarsınız.', 'İş', 'Ajan uygular.']) {
    expect(lines.filter((l) => l === `- text: ${t}` || l === `- paragraph: ${t}`), `adım metni ayrı düğüm: ${t}`).toEqual([])
  }
  expect(lines.filter((l) => l.startsWith('- img ')), 'img düğümü').toHaveLength(1)
  await expect(page.locator('.auth-panel').locator('a,button,input,[tabindex]')).toHaveCount(0)
  await expect(page.getByText('TabTab', { exact: true }).locator('visible=true')).toHaveCount(1)
  await context.close()
})

test('AC-4: ad ve rol bütünlüğü: her ad tam 1 öğe, bağlantı hedefleri, sekme sırası, Enter gönderir, bekleme ve hata', async ({ browser }) => {
  const { context, page } = await open(browser, { passkey: true })
  await expect(page.getByLabel('Kullanıcı adı')).toHaveCount(1)
  await expect(page.getByLabel(/^Parola/)).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Karakterleri göster' })).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Giriş yap', exact: true })).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Passkey ile giriş yap' })).toHaveCount(1)
  const forgot = page.getByRole('link', { name: 'Parolamı unuttum' })
  const setup = page.getByRole('link', { name: 'Kurulum' })
  await expect(forgot).toHaveCount(1)
  await expect(setup).toHaveCount(1)
  await expect(forgot).toHaveAttribute('href', '/kurtarma')
  await expect(setup).toHaveAttribute('href', '/baslangic')

  // Sekme sırası: kullanıcı adı -> parola -> göster -> Parolamı unuttum -> Giriş yap -> passkey -> Kurulum.
  await page.getByLabel('Kullanıcı adı').focus()
  const order: Array<[string, () => ReturnType<Page['locator']>]> = [
    ['Parola', () => page.getByLabel(/^Parola/)],
    ['Karakterleri göster', () => page.getByRole('button', { name: 'Karakterleri göster' })],
    ['Parolamı unuttum', () => forgot],
    ['Giriş yap', () => page.getByRole('button', { name: 'Giriş yap', exact: true })],
    ['Passkey', () => page.getByRole('button', { name: 'Passkey ile giriş yap' })],
    ['Kurulum', () => setup],
  ]
  for (const [ad, get] of order) {
    await page.keyboard.press('Tab')
    await expect(get(), ad).toBeFocused()
    const ow = await get().evaluate((e) => parseFloat(getComputedStyle(e).outlineWidth) || 0)
    const hasRing = await get().evaluate((e) => getComputedStyle(e).outlineStyle !== 'none' || getComputedStyle(e).boxShadow !== 'none' || e.closest('.input') !== null)
    expect(ow > 0 || hasRing, `${ad} odak göstergesi`).toBe(true)
  }

  // Parolada Enter gönderir; bekleyen düğme ve sr-only durum; 401 sonrası alert aynen.
  await page.route('**/api/v1/auth/login', async (r) => {
    await new Promise((ok) => setTimeout(ok, 800))
    await r.fulfill({ status: 401, contentType: 'application/problem+json', body: JSON.stringify(PROBLEM) })
  })
  await page.getByLabel('Kullanıcı adı').fill('x')
  await page.getByLabel(/^Parola/).fill('yanlis-parola-1')
  const sent = page.waitForRequest((r) => r.url().includes('/api/v1/auth/login') && r.method() === 'POST')
  await page.getByLabel(/^Parola/).press('Enter')
  await sent
  const busy = page.getByRole('button', { name: 'Bekleniyor...' })
  await expect(busy).toBeVisible()
  await expect(busy).toHaveAttribute('aria-busy', 'true')
  await expect(page.getByRole('status')).toHaveText('Giriş isteği gönderiliyor')
  await expect(page.locator('.btn .spin')).toHaveCount(1)
  const alert = page.getByRole('alert')
  await expect(alert).toBeVisible({ timeout: 10_000 })
  await expect(alert).toHaveText('Oturum açmanız gerekiyor.')
  await expect(page.getByRole('button', { name: 'Giriş yap', exact: true })).toHaveCount(1)
  await expect(page.locator('.btn .spin')).toHaveCount(0)
  await context.close()
})

test('AC-4: passkey kapalıyken "ya da" ve passkey düğmesi yok; parola göster/gizle gerçek tarayıcıda', async ({ browser }) => {
  const { context, page } = await open(browser, { passkey: false })
  await expect(page.getByRole('button', { name: 'Passkey ile giriş yap' })).toHaveCount(0)
  await expect(page.getByText('ya da', { exact: true })).toHaveCount(0)
  const pw = page.getByLabel(/^Parola/)
  await expect(pw).toHaveAttribute('type', 'password')
  await pw.fill('gizli-parola-9')
  await page.getByRole('button', { name: 'Karakterleri göster' }).click()
  await expect(pw).toHaveAttribute('type', 'text')
  await expect(pw).toHaveValue('gizli-parola-9')
  await page.getByRole('button', { name: 'Karakterleri göster' }).click()
  await expect(pw).toHaveAttribute('type', 'password')
  await context.close()
})

/** Panelde sonlu ve sonsuz animasyonların özeti. */
const summarize = (page: Page) =>
  page.evaluate(() => {
    const panel = document.querySelector('.auth-panel')!
    const list = panel.getAnimations({ subtree: true })
    const fin: number[] = []
    const inf: string[] = []
    for (const a of list) {
      const t = a.effect!.getComputedTiming()
      if (t.iterations === Infinity) inf.push((a.effect as KeyframeEffect).target?.getAttribute('class') ?? '')
      else fin.push(Number(t.endTime))
    }
    return { fin: fin.length, max: Math.max(0, ...fin), inf }
  })

/** Panelin her öğesinin hesaplanmış opaklık, dönüşüm ve çizgi kayması (sıra: belge sırası); imleç hariç. */
const endState = (page: Page) =>
  page.evaluate(() => {
    const norm = (t: string) => (t === 'matrix(1, 0, 0, 1, 0, 0)' ? 'none' : t)
    return Array.from(document.querySelectorAll('.auth-panel *'))
      .filter((e) => !e.classList.contains('lp-caret'))
      .map((e) => {
        const cs = getComputedStyle(e)
        return `${e.tagName}.${e.getAttribute('class') ?? ''}|${cs.opacity}|${norm(cs.transform)}|${cs.strokeDashoffset}`
      })
  })

async function waitFinished(page: Page): Promise<void> {
  await page.waitForFunction(
    () => document.querySelector('.auth-panel')!.getAnimations({ subtree: true }).every((a) => a.effect!.getComputedTiming().iterations === Infinity || a.playState === 'finished'),
    undefined,
    { timeout: 5_500 },
  )
}

test('AC-7: varsayılan hareket: >= 12 sonlu animasyon, son bitiş <= 4.3 s, tek sonsuz (imleç), bitişte tam çizim, yazmak animasyon başlatmaz', async ({ browser }) => {
  const { context, page } = await open(browser, { reducedMotion: 'no-preference', store: { [MOTION_KEY]: 'full' } })
  const s = await summarize(page)
  expect(s.fin, 'sonlu animasyon').toBeGreaterThanOrEqual(12)
  expect(s.max, 'son sonlu bitiş (ms)').toBeLessThanOrEqual(4300)
  await waitFinished(page)
  const after = await summarize(page)
  expect(after.inf, 'sonsuz animasyon').toHaveLength(1)
  expect(after.inf[0]).toContain('lp-caret')
  const end = await page.evaluate(() => ({
    paths: Array.from(document.querySelectorAll('.auth-panel path.lp-a-draw')).map((e) => getComputedStyle(e).strokeDashoffset),
    texts: Array.from(document.querySelectorAll('.auth-panel .lp-a-show, .auth-panel .lp-pitch, .auth-panel .lp-a-pop, .auth-panel .lp-a-fade')).map((e) => { const cs = getComputedStyle(e); return [cs.opacity, cs.transform] }),
  }))
  expect(end.paths.length).toBeGreaterThanOrEqual(3)
  for (const d of end.paths) expect(parseFloat(d)).toBe(0)
  expect(end.texts.length).toBeGreaterThan(0)
  for (const [o, t] of end.texts) {
    expect(o).toBe('1')
    expect(['none', 'matrix(1, 0, 0, 1, 0, 0)']).toContain(t)
  }
  const before = await page.evaluate(() => document.querySelector('.auth-panel')!.getAnimations({ subtree: true }).filter((a) => a instanceof CSSAnimation).length)
  await page.getByLabel('Kullanıcı adı').fill('yazilan-ad')
  await page.getByLabel(/^Parola/).fill('yazilan-parola')
  const afterTyping = await page.evaluate(() => document.querySelector('.auth-panel')!.getAnimations({ subtree: true }).filter((a) => a instanceof CSSAnimation).length)
  expect(afterTyping, 'yazınca yeni panel animasyonu').toBe(before)
  await context.close()
})

const MATRIX: Array<{ ad: string; opts: Opts; calm: boolean }> = [
  { ad: '(a) depo boş + OS reduce', opts: { reducedMotion: 'reduce' }, calm: true },
  { ad: '(b) depo reduced + OS no-preference', opts: { reducedMotion: 'no-preference', store: { [MOTION_KEY]: 'reduced' } }, calm: true },
  { ad: '(c) depo off', opts: { reducedMotion: 'no-preference', store: { [MOTION_KEY]: 'off' } }, calm: true },
  { ad: '(d) depo full + OS reduce', opts: { reducedMotion: 'reduce', store: { [MOTION_KEY]: 'full' } }, calm: false },
]
for (const m of MATRIX) {
  test(`AC-8 ${m.ad}`, async ({ browser }) => {
    // Tam çizim referansı: varsayılan hareketin bitiş durumu.
    const ref = await open(browser, { reducedMotion: 'no-preference', store: { [MOTION_KEY]: 'full' } })
    await waitFinished(ref.page)
    const full = await endState(ref.page)
    await ref.context.close()

    const { context, page } = await open(browser, m.opts)
    await page.waitForTimeout(400)
    const r = await page.evaluate(() => {
      const running = (a: Animation) => a.playState === 'running' || a.pending
      const panel = document.querySelector('.auth-panel')!
      const live = panel.getAnimations({ subtree: true }).filter(running)
      const card = document.querySelector('.auth-card')!.getAnimations({ subtree: true }).filter(running)
      return { panel: live.length, card: card.length, caret: getComputedStyle(document.querySelector('.lp-caret')!).opacity }
    })
    if (m.calm) {
      expect(r.panel, '.auth-panel * çalışan animasyon').toBe(0)
      expect(r.card, 'kart animasyonu').toBe(0)
      expect(r.caret, 'imleç opaklığı').toBe('1')
      expect(await endState(page), 'bitiş durumu AC-7 ile aynı').toEqual(full)
    } else {
      expect(r.panel, 'çalışan animasyon').toBeGreaterThanOrEqual(1)
    }
    await context.close()
  })
}

test('AC-9: .auth-panel ve .auth-side içinde [style] 0; CSP ihlali 0; dış font/script/görsel isteği 0', async ({ browser }) => {
  const context = await browser.newContext({ baseURL: process.env.E2E_ORIGIN })
  await context.addInitScript(() => {
    const w = window as unknown as Counter
    w.__csp = 0
    document.addEventListener('securitypolicyviolation', () => { w.__csp++ })
  })
  const page = await context.newPage()
  const origin = new URL(process.env.E2E_ORIGIN!).origin
  const external: string[] = []
  const images: string[] = []
  page.on('request', (r) => {
    const u = r.url()
    if (/fonts\.googleapis|fonts\.gstatic/.test(u)) external.push(u)
    if (['script', 'image', 'font', 'stylesheet'].includes(r.resourceType()) && !u.startsWith(origin) && !u.startsWith('data:')) external.push(u)
    if (r.resourceType() === 'image') images.push(u)
  })
  await page.goto('/giris')
  await expect(page.getByRole('heading', { name: 'Giriş', level: 1 })).toBeVisible({ timeout: 20_000 })
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(500)
  await expect(page.locator('.auth-panel [style], .auth-side [style]')).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as Counter).__csp), 'CSP ihlali').toBe(0)
  expect(external, 'dış istek').toEqual([])
  expect(images, 'görsel isteği').toEqual([])
  await context.close()
})

for (const scheme of ['light', 'dark'] as const) {
  test(`AC-14: 1280 ${scheme}: Parolamı unuttum Parola satırında, 44 px girdi ve düğmeler, panel ve kartta gölge/gradyan yok`, async ({ browser }) => {
    const { context, page } = await open(browser, { colorScheme: scheme, passkey: true })
    const geo = await page.evaluate(() => {
      const label = document.querySelector('.lp-pass label')!
      const range = document.createRange()
      range.selectNodeContents(label)
      const lr = range.getBoundingClientRect()
      const fr = document.querySelector('.lp-forgot')!.getBoundingClientRect()
      return { labelRight: lr.right, labelMid: lr.top + lr.height / 2, left: fr.left, mid: fr.top + fr.height / 2, text: label.textContent }
    })
    expect(geo.text).toMatch(/^Parola/)
    expect(geo.left, 'Parolamı unuttum etiketin sağında').toBeGreaterThanOrEqual(geo.labelRight)
    expect(Math.abs(geo.mid - geo.labelMid), 'dikey fark').toBeLessThan(8)
    const inputs = page.locator('.auth-split .input')
    expect(await inputs.count()).toBe(2)
    for (let i = 0; i < 2; i++) expect((await inputs.nth(i).boundingBox())!.height, `girdi ${i}`).toBeCloseTo(44, 0)
    for (const name of ['Giriş yap', 'Passkey ile giriş yap']) expect((await page.getByRole('button', { name, exact: true }).boundingBox())!.height, name).toBeCloseTo(44, 0)
    const flat = await page.evaluate(() => {
      const els = [document.querySelector('.auth-card')!, ...Array.from(document.querySelectorAll('.auth-panel *')), document.querySelector('.auth-panel')!]
      return els.filter((e) => { const cs = getComputedStyle(e); return cs.boxShadow !== 'none' || cs.backgroundImage !== 'none' }).map((e) => e.getAttribute('class') ?? e.tagName)
    })
    expect(flat, 'gölge veya gradyan').toEqual([])
    await context.close()
  })
}

// Korunan davranış (eski giris-gorsel.spec.ts, spec 0013/0014): hâlâ doğru olanlar, adlar aynı kaldı.
test('0013 AC-5: hover geçişi, odak halkası, hata uyarısı animasyonu', async ({ browser }) => {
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
  const errColor = await alert.evaluate((e) => getComputedStyle(e).color)
  const dangerColor = await page.evaluate(() => {
    const probe = document.createElement('span')
    probe.style.color = 'var(--danger)'
    document.body.appendChild(probe)
    const c = getComputedStyle(probe).color
    probe.remove()
    return c
  })
  expect(errColor).toBe(dangerColor)
  await context.close()
})


test('0013 AC-7: parola göster/gizle gerçek tarayıcıda; yenilemede ve gönderimde gizli', async ({ browser }) => {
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


for (const reduce of [false, true]) {
  test(`0013 AC-14: bekleyen girişte gösterge ve Bekleniyor...${reduce ? ' (OS reduce)' : ''}; bitince tek Giriş yap`, async ({ browser }) => {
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

// Spec 0017 koyu palet B: form sütunu --auth-* zemini; /kurtarma koyuda eski --bg / --bg-sunken zeminini korur.
test('koyu B: 1280 dark form sütunu --auth-bg, girdi --auth-field; /kurtarma dark --bg-sunken/--surface değişmedi', async ({ browser }) => {
  const { context, page } = await open(browser, { colorScheme: 'dark' })
  expect(await page.locator('.auth-side').evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(21, 35, 59)')
  expect(await page.locator('.auth-split .input').first().evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(15, 27, 48)')
  expect(await page.locator('.auth-card h1').evaluate((e) => getComputedStyle(e).color)).toBe('rgb(230, 237, 247)')
  await page.goto('/kurtarma')
  await expect(page.locator('.auth-card')).toBeVisible()
  expect(await page.locator('.auth-page').evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(22, 26, 29)')
  expect(await page.locator('.auth-card').evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(34, 39, 43)')
  await context.close()
})

// Spec 0014 AC-10 (G-8): bekleyen birincil düğmenin hesaplanmış renk/zemin çifti (alfa, üstündeki zeminle opak hâle çevrilir) >= 4.5:1.
for (const scheme of ['light', 'dark'] as const) {
  test(`0014 AC-10: bekleyen birincil düğme kontrastı >= 4.5:1 (${scheme})`, async ({ browser }) => {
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

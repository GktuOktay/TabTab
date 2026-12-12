import { readFileSync } from 'node:fs'
import type { Browser, BrowserContext, Page } from '@playwright/test'
import { test, expect } from '../../support/no-tour.js'

// Spec 0015 P3: logo yenileme e2e, WebKit kolu (AC-2,3,5,6 hover,7a,10,11,12,13,14d). Her vaka yeni bağlam.
const THEME_KEY = 'tabtab-tema'

/** Token değerleri (spec §4 tablosu), computed rgb olarak. */
const RGB = {
  light: { a: 'rgb(12, 102, 228)', fg: 'rgb(255, 255, 255)', soft: 'rgb(177, 208, 255)' },
  dark: { a: 'rgb(87, 157, 255)', fg: 'rgb(29, 33, 37)', soft: 'rgb(28, 58, 107)' },
} as const
const HEX = { light: { fg: '#FFFFFF', soft: '#B1D0FF', a: '#0C66E4' }, dark: { fg: '#1D2125', soft: '#1C3A6B', a: '#579DFF' } } as const

interface Opts {
  viewport?: { width: number; height: number }
  reducedMotion?: 'reduce' | 'no-preference'
  colorScheme?: 'light' | 'dark'
  store?: Record<string, string>
  session?: boolean
  dpr?: number
}

interface AnimInfo { kind: string; name: string; prop: string; delay: number; end: number; iterations: number; target: string; running: boolean }
interface Collector { __anims: Set<Animation>; __csp: number }

/** Sayfa ömrü boyunca her kare `document.getAnimations()` toplar: biten girişler de sayılır. */
function collect(): void {
  const w = window as unknown as Collector
  w.__anims = new Set()
  w.__csp = 0
  document.addEventListener('securitypolicyviolation', () => { w.__csp++ })
  const tick = () => {
    for (const a of document.getAnimations()) w.__anims.add(a)
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

async function newContext(browser: Browser, o: Opts): Promise<BrowserContext> {
  const storage = o.session ? (JSON.parse(readFileSync(process.env.E2E_STATE!, 'utf8')) as { storage: Awaited<ReturnType<BrowserContext['storageState']>> }).storage : undefined
  const context = await browser.newContext({
    baseURL: process.env.E2E_ORIGIN,
    viewport: o.viewport ?? { width: 1280, height: 800 },
    reducedMotion: o.reducedMotion,
    colorScheme: o.colorScheme,
    deviceScaleFactor: o.dpr ?? 1,
    ...(storage ? { storageState: storage } : {}),
  })
  await context.addInitScript(collect)
  if (o.store) await context.addInitScript((s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v) }, o.store)
  return context
}

async function openGiris(browser: Browser, o: Opts = {}): Promise<{ context: BrowserContext; page: Page }> {
  const context = await newContext(browser, o)
  const page = await context.newPage()
  await page.goto('/giris')
  await expect(page.getByRole('heading', { name: 'Giriş', level: 1 })).toBeVisible({ timeout: 20_000 })
  return { context, page }
}

async function openApp(browser: Browser, path: string, o: Opts = {}): Promise<{ context: BrowserContext; page: Page }> {
  const context = await newContext(browser, { ...o, session: true })
  const page = await context.newPage()
  await page.goto(path)
  await expect(page.locator(path.startsWith('/baslangic') ? '.sw-top .logo-mark' : 'header a.logo svg.logo-mark')).toBeVisible({ timeout: 20_000 })
  return { context, page }
}

/** Kapsamdaki işaretlerin toplanmış animasyonları. */
const anims = (page: Page, scope: string): Promise<AnimInfo[]> =>
  page.evaluate((s) => {
    const w = window as unknown as Collector
    const out: AnimInfo[] = []
    for (const a of w.__anims) {
      const eff = a.effect as KeyframeEffect | null
      const t = eff?.target
      if (!t || !t.closest(s)) continue
      const timing = eff.getComputedTiming()
      out.push({
        kind: a instanceof CSSTransition ? 'transition' : a instanceof CSSAnimation ? 'animation' : 'other',
        name: a instanceof CSSAnimation ? a.animationName : a instanceof CSSTransition ? a.transitionProperty : '',
        prop: a instanceof CSSTransition ? a.transitionProperty : '',
        delay: Number(timing.delay),
        end: Number(timing.endTime),
        iterations: Number(timing.iterations),
        target: t.getAttribute('class') ?? t.tagName,
        running: a.playState === 'running' || a.pending,
      })
    }
    return out
  }, scope)

/** Şu an çalışan animasyonlar (canlı). */
const running = (page: Page, scope: string): Promise<{ inf: number; all: number }> =>
  page.evaluate((s) => {
    const list = Array.from(document.querySelectorAll(s)).flatMap((e) => e.getAnimations({ subtree: true }))
    const live = list.filter((a) => a.playState === 'running' || a.pending)
    return { all: live.length, inf: live.filter((a) => a.effect!.getComputedTiming().iterations === Infinity).length }
  }, scope)

const tx = (page: Page, sel: string): Promise<number> =>
  page.evaluate((s) => {
    const t = getComputedStyle(document.querySelector(s)!).transform
    if (t === 'none') return 0
    return new DOMMatrixReadOnly(t).m41
  }, sel)

const TOPBAR_MARK = 'header a.logo svg.logo-mark'

test('AC-2: /giris, /baslangic ve Topbar işaretlerinde [style] 0, CSP ihlali 0', async ({ browser }) => {
  for (const path of ['/giris', '/baslangic', '/']) {
    const { context, page } = path === '/giris' ? await openGiris(browser) : await openApp(browser, path)
    await page.waitForTimeout(700)
    await expect(page.locator('.logo-mark').first()).toBeVisible()
    expect(await page.locator('.logo-mark[style], .logo-mark [style]').count(), `${path} [style]`).toBe(0)
    expect(await page.evaluate(() => (window as unknown as Collector).__csp), `${path} CSP ihlali`).toBe(0)
    await context.close()
  }
})

/** AC-3: 16/24 px lm-s okunurluğu; geometri (getBBox) ve piksel sayımı. */
async function geometry(page: Page, size: number) {
  return page.evaluate((px) => {
    const svg = document.querySelector('header a.logo svg.logo-mark')!
    svg.setAttribute('width', String(px))
    svg.setAttribute('height', String(px))
    const k = px / 24
    const box = (d: string) => {
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      p.setAttribute('d', d)
      svg.appendChild(p)
      const b = p.getBBox()
      p.remove()
      return { x: b.x, y: b.y, w: b.width, h: b.height }
    }
    const sub = (cls: string) => svg.querySelector(cls)!.getAttribute('d')!.split('Z').filter(Boolean).map((s) => box(`${s}Z`))
    const [h1, b1] = sub('.lm-a1')
    const [h2, b2] = sub('.lm-a2')
    return {
      rowGap: (h2!.y - (h1!.y + h1!.h)) * k,
      headBar: Math.min(b1!.x - (h1!.x + h1!.w), b2!.x - (h2!.x + h2!.w)) * k,
      thinnest: Math.min(b1!.w, b2!.w, h1!.h / 2) * k,
      edge: Math.min(h1!.x, 24 - (b2!.x + b2!.w), h1!.y, 24 - (h2!.y + h2!.h)) * k,
    }
  }, size)
}

test('AC-3 geometri: lm-s 16 ve 24 px', async ({ browser }) => {
  const { context, page } = await openApp(browser, '/')
  for (const size of [24, 16]) {
    const g = await geometry(page, size)
    expect(g.rowGap, `${size}px satır arası`).toBeGreaterThanOrEqual(1.5)
    expect(g.headBar, `${size}px baş-çubuk`).toBeGreaterThanOrEqual(1.5)
    expect(g.thinnest, `${size}px en ince`).toBeGreaterThanOrEqual(1.5)
    expect(g.edge, `${size}px tile kenarı`).toBeGreaterThanOrEqual(1)
  }
  await context.close()
})

for (const scheme of ['light', 'dark'] as const) {
  test(`AC-3 piksel: 16 px lm-s iç glyph kutusu (${scheme})`, async ({ browser }) => {
    const { context, page } = await openApp(browser, '/', { colorScheme: scheme, store: { [THEME_KEY]: scheme } })
    await page.evaluate(() => { Array.from(document.querySelectorAll('header .logo-mark')).forEach((e) => e.getAnimations({ subtree: true }).forEach((a) => a.finish())) })
    // Piksel ızgarasına oturması için işareti tam sayı konuma sabitle (CSSOM; satır içi style özniteliği değil).
    await page.locator(TOPBAR_MARK).evaluate((e) => {
      e.setAttribute('width', '16')
      e.setAttribute('height', '16')
      const st = (e as SVGElement).style
      st.position = 'fixed'
      st.left = '100px'
      st.top = '100px'
      st.zIndex = '9999'
    })
    await page.mouse.move(700, 500)
    await page.waitForTimeout(300)
    const png = (await page.screenshot({ clip: { x: 100, y: 100, width: 16, height: 16 }, animations: 'disabled' })).toString('base64')
    const decoder = await context.newPage()
    await decoder.goto('about:blank')
    const r = await decoder.evaluate(async ({ b64, hex }) => {
      const img = new Image()
      img.src = `data:image/png;base64,${b64}`
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.width
      c.height = img.height
      const ctx = c.getContext('2d')!
      ctx.drawImage(img, 0, 0)
      const d = ctx.getImageData(0, 0, img.width, img.height).data
      const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
      const [fg, soft, tile] = [rgb(hex.fg), rgb(hex.soft), rgb(hex.a)]
      const near = (i: number, c: number[]) => Math.max(Math.abs(d[i]! - c[0]!), Math.abs(d[i + 1]! - c[1]!), Math.abs(d[i + 2]! - c[2]!)) <= 24
      let nf = 0, ns = 0, nt = 0
      for (let y = 3; y < 13; y++)
        for (let x = 2; x < 14; x++) {
          const i = (y * img.width + x) * 4
          if (near(i, fg)) nf++
          else if (near(i, soft)) ns++
          else if (near(i, tile)) nt++
        }
      return { w: img.width, h: img.height, nf, ns, nt }
    }, { b64: png, hex: HEX[scheme] })
    expect([r.w, r.h]).toEqual([16, 16])
    const area = 120
    expect(r.nf / area, `fg ${JSON.stringify(r)}`).toBeGreaterThanOrEqual(0.08)
    expect(r.nf / area).toBeLessThanOrEqual(0.24)
    expect(r.ns / area, `soft ${JSON.stringify(r)}`).toBeGreaterThanOrEqual(0.08)
    expect(r.ns / area).toBeLessThanOrEqual(0.24)
    expect((r.nf + r.ns) / area, 'ikisi birlikte').toBeGreaterThanOrEqual(0.2)
    expect((r.nf + r.ns) / area).toBeLessThanOrEqual(0.45)
    expect(r.nt / area, 'tile zemini').toBeGreaterThanOrEqual(0.33)
    await context.close()
  })
}

/** Giriş animasyonu: lockup işaretinde >= 3 sonlu animasyon, bitiş <= 600 ms; bitince statik. */
async function expectIntro(page: Page, scope: string, label: string) {
  await expect.poll(async () => (await anims(page, scope)).filter((a) => a.kind === 'animation').length, { message: `${label} giriş animasyonu`, timeout: 5_000 }).toBeGreaterThanOrEqual(3)
  const list = (await anims(page, scope)).filter((a) => a.kind === 'animation')
  for (const a of list) {
    expect(a.iterations, `${label} ${a.name} sonlu`).not.toBe(Infinity)
    expect(a.end, `${label} ${a.name} gecikme+süre`).toBeLessThanOrEqual(600)
  }
  expect(Math.max(...list.map((a) => a.end)), `${label} en geç bitiş`).toBeGreaterThanOrEqual(500)
  await page.waitForTimeout(900)
  const st = await page.evaluate((s) => {
    const mark = document.querySelector(s)!
    return ['.lm-tile', '.lm-a1', '.lm-a2'].map((q) => {
      const cs = getComputedStyle(mark.querySelector(q)!)
      return { q, opacity: cs.opacity, transform: cs.transform }
    })
  }, scope)
  for (const s of st) {
    expect(s.opacity, `${label} ${s.q} opacity`).toBe('1')
    expect(['none', 'matrix(1, 0, 0, 1, 0, 0)'], `${label} ${s.q} transform`).toContain(s.transform)
  }
  const live = await running(page, scope)
  expect(live.inf, `${label} lockup'ta sonsuz animasyon`).toBe(0)
}

test('AC-5: /giris ve /baslangic lockup girişi bir kez, <= 600 ms, sonra statik', async ({ browser }) => {
  const a = await openGiris(browser)
  await expectIntro(a.page, '.auth-card .logo-mark', '/giris')
  await a.context.close()
  const b = await openApp(browser, '/baslangic')
  await expectIntro(b.page, '.sw-top .logo-mark', '/baslangic')
  await b.context.close()
})

test('AC-6: Topbar hover ok 2 yaklaşık 3 px kayar, ayrılınca döner', async ({ browser }) => {
  const { context, page } = await openApp(browser, '/')
  await page.waitForTimeout(900)
  expect(await tx(page, `${TOPBAR_MARK} .lm-a2`)).toBeCloseTo(0, 1)
  await page.locator('header a.logo').hover()
  await expect.poll(() => tx(page, `${TOPBAR_MARK} .lm-a2`), { timeout: 2_000 }).toBeGreaterThanOrEqual(2)
  expect(await tx(page, `${TOPBAR_MARK} .lm-a2`)).toBeLessThanOrEqual(4)
  expect(await page.evaluate((q) => getComputedStyle(document.querySelector(q)!).transitionProperty, `${TOPBAR_MARK} .lm-a2`)).toBe('transform')
  expect((await anims(page, TOPBAR_MARK)).some((a) => a.kind === 'transition' && a.prop === 'transform'), 'CSSTransition oluştu').toBe(true)
  await page.mouse.move(700, 500)
  await expect.poll(() => tx(page, `${TOPBAR_MARK} .lm-a2`), { timeout: 2_000 }).toBeCloseTo(0, 1)
  await context.close()
})

test('AC-7 (a): depo boş + OS reduce: işaret animasyonu 0, hover identity', async ({ browser }) => {
  const g = await openGiris(browser, { reducedMotion: 'reduce' })
  await g.page.waitForTimeout(1_000)
  expect((await running(g.page, '.logo-mark')).all, '/giris çalışan').toBe(0)
  expect((await anims(g.page, '.logo-mark')).length, '/giris hiç animasyon').toBe(0)
  await g.context.close()
  for (const path of ['/baslangic', '/']) {
    const a = await openApp(browser, path, { reducedMotion: 'reduce' })
    await a.page.waitForTimeout(1_000)
    expect((await running(a.page, '.logo-mark')).all, `${path} çalışan`).toBe(0)
    if (path === '/') {
      await a.page.locator('header a.logo').hover()
      await a.page.waitForTimeout(400)
      expect(await tx(a.page, `${TOPBAR_MARK} .lm-a2`), 'hover identity').toBeCloseTo(0, 1)
    }
    await a.context.close()
  }
})

test('AC-10: /favicon.svg 200 image/svg+xml; 16x16 belgede açık ve koyu tamponlar farklı ve boş değil; index.html rel=icon', async ({ browser }) => {
  const shots: Record<string, string> = {}
  for (const scheme of ['light', 'dark'] as const) {
    const context = await newContext(browser, { colorScheme: scheme, viewport: { width: 16, height: 16 } })
    const res = await context.request.get(`${process.env.E2E_ORIGIN}/favicon.svg`)
    expect(res.status()).toBe(200)
    expect(res.headers()['content-type']).toContain('image/svg+xml')
    const page = await context.newPage()
    await page.goto('/favicon.svg')
    shots[scheme] = (await page.screenshot()).toString('base64')
    const decoder = await context.newPage()
    await decoder.goto('about:blank')
    const arrow = await decoder.evaluate(async ({ b64, hex }) => {
      const img = new Image()
      img.src = `data:image/png;base64,${b64}`
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.width
      c.height = img.height
      const ctx = c.getContext('2d')!
      ctx.drawImage(img, 0, 0)
      const d = ctx.getImageData(0, 0, img.width, img.height).data
      const f = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
      let n = 0
      for (let i = 0; i < d.length; i += 4) if (Math.max(Math.abs(d[i]! - f[0]!), Math.abs(d[i + 1]! - f[1]!), Math.abs(d[i + 2]! - f[2]!)) <= 24) n++
      return n
    }, { b64: shots[scheme]!, hex: HEX[scheme].fg })
    expect(arrow, `${scheme} ok pikseli`).toBeGreaterThan(0)
    await context.close()
  }
  expect(shots.light).not.toBe(shots.dark)
  const context = await newContext(browser, {})
  const html = await (await context.request.get(`${process.env.E2E_ORIGIN}/`)).text()
  expect(html).toContain('<link rel="icon" type="image/svg+xml" href="/favicon.svg"')
  await context.close()
})

test('AC-11: ariaSnapshot: TabTab adı lockup başına bir kez (/giris, /baslangic, Topbar)', async ({ browser }) => {
  const g = await openGiris(browser)
  const gs = await g.page.locator('.auth-card .logo-lockup').ariaSnapshot()
  expect(gs.match(/TabTab/g), gs).toHaveLength(1)
  await g.context.close()
  const b = await openApp(browser, '/baslangic')
  const bs = await b.page.locator('.sw-top .logo-lockup').ariaSnapshot()
  expect(bs.match(/TabTab/g), bs).toHaveLength(1)
  await b.context.close()
  const t = await openApp(browser, '/')
  const ts = await t.page.locator('header a.logo .logo-lockup').ariaSnapshot()
  expect(ts.match(/TabTab/g), ts).toHaveLength(1)
  await expect(t.page.getByRole('link', { name: 'TabTab ana sayfa' })).toHaveCount(1)
  await t.context.close()
})

test('AC-12: /giris hero: eski motif yok, 144x144 (168,208), 1280 ve 375x667 yerleşim, L1 genliği <= 6', async ({ browser }) => {
  const { context, page } = await openGiris(browser)
  await expect(page.locator('.auth-art .lm-hero')).toHaveCount(1)
  for (const c of ['.art-motif', '.art-tab1', '.art-tab2']) await expect(page.locator(c)).toHaveCount(0)
  await expect(page.locator('.auth-art')).toHaveAttribute('aria-hidden', 'true')
  await expect(page.locator('.auth-art').locator('a,button,input,[tabindex]')).toHaveCount(0)
  const hero = page.locator('.auth-art svg.lm-hero')
  await expect(hero).toHaveAttribute('x', '168')
  await expect(hero).toHaveAttribute('y', '208')
  await expect(hero).toHaveAttribute('width', '144')
  await expect(hero).toHaveAttribute('height', '144')
  await page.waitForTimeout(1_500)
  const amp = await page.evaluate(() => {
    const a = document.querySelector('.lm-hero .lm-a2')!.getAnimations().filter((x) => x.effect!.getComputedTiming().iterations === Infinity)
    const vals = a.flatMap((x) => (x.effect as KeyframeEffect).getKeyframes().map((k) => String(k.transform ?? '')))
    return { n: a.length, max: Math.max(...vals.map((v) => Math.abs(parseFloat(/translateX\((-?[\d.]+)/.exec(v)?.[1] ?? '0')))) }
  })
  expect(amp.n, 'hero sonsuz animasyon').toBeGreaterThanOrEqual(1)
  expect(amp.max).toBeLessThanOrEqual(6)
  await context.close()

  const m = await openGiris(browser, { viewport: { width: 375, height: 667 } })
  const r = await m.page.evaluate(() => {
    const h = document.querySelector('.auth-art svg.lm-hero')!.getBoundingClientRect()
    const s = document.querySelector('.auth-art')!.getBoundingClientRect()
    const w = Math.max(0, Math.min(h.right, s.right) - Math.max(h.left, s.left))
    const v = Math.max(0, Math.min(h.bottom, s.bottom) - Math.max(h.top, s.top))
    return { ratio: (w * v) / (h.width * h.height), sw: document.documentElement.scrollWidth, iw: window.innerWidth }
  })
  expect(r.ratio, 'hero kutusunun şeritte görünen oranı').toBeGreaterThanOrEqual(0.8)
  expect(r.sw).toBeLessThanOrEqual(r.iw)
  const submit = await m.page.getByRole('button', { name: 'Giriş yap', exact: true }).boundingBox()
  expect(submit!.y + submit!.height).toBeLessThanOrEqual(667)
  await m.context.close()
})

for (const scheme of ['light', 'dark'] as const) {
  test(`AC-13: ${scheme} tema renkleri (lm-s Topbar, lm-m AuthLayout, lm-l hero)`, async ({ browser }) => {
    const c = RGB[scheme]
    const opts: Opts = { colorScheme: scheme, store: { [THEME_KEY]: scheme } }
    const a = await openApp(browser, '/', opts)
    const fill = (sel: string, prop: string) => a.page.evaluate(([s, p]) => getComputedStyle(document.querySelector(s!)!).getPropertyValue(p!), [sel, prop])
    expect(await fill(`${TOPBAR_MARK} .lm-tile`, 'fill')).toBe(c.a)
    expect(await fill(`${TOPBAR_MARK} .lm-a2`, 'fill')).toBe(c.fg)
    expect(await fill(`${TOPBAR_MARK} .lm-a1`, 'fill')).toBe(c.soft)
    await a.context.close()
    const g = await openGiris(browser, opts)
    const gf = (sel: string, prop: string) => g.page.evaluate(([s, p]) => getComputedStyle(document.querySelector(s!)!).getPropertyValue(p!), [sel, prop])
    for (const root of ['.auth-card svg.lm-m', '.auth-art svg.lm-l']) {
      expect(await gf(`${root} .lm-g1`, 'stop-color'), `${root} g1`).toBe(c.a)
      expect(await gf(`${root} .lm-a2`, 'stroke'), `${root} a2`).toBe(c.fg)
      expect(await gf(`${root} .lm-a1`, 'stroke'), `${root} a1`).toBe(c.soft)
    }
    await g.context.close()
  })
}

test('AC-14d: /giris yüklemesinde image isteği 0, font yalnız inter-latin*', async ({ browser }) => {
  const context = await newContext(browser, {})
  const page = await context.newPage()
  const seen: Array<{ type: string; url: string }> = []
  page.on('request', (r) => seen.push({ type: r.resourceType(), url: r.url() }))
  await page.goto('/giris')
  await expect(page.getByRole('heading', { name: 'Giriş', level: 1 })).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(500)
  expect(seen.filter((s) => s.type === 'image').map((s) => s.url), 'image istekleri').toEqual([])
  for (const f of seen.filter((s) => s.type === 'font')) expect(f.url, 'font').toMatch(/inter-latin/)
  await context.close()
})

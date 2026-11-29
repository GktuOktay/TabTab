import { test as base, expect, type Browser } from '@playwright/test'

// Başlangıç turu (ilk girişte açılan diyalog) testlerin tıklamalarını örter. Her bağlamda "görüldü" işaretlenir;
// turun kendisini sınayan bir test bunu kendi bağlamında `localStorage.removeItem` ile geri alabilir.
export const STARTER_TOUR_KEY = 'tabtab-baslangic-turu'
const patched = new WeakSet<object>()

function patch(browser: Browser): void {
  const proto = Object.getPrototypeOf(browser) as Browser
  if (patched.has(proto)) return
  patched.add(proto)
  const orig = proto.newContext
  proto.newContext = async function (this: Browser, ...args: Parameters<Browser['newContext']>) {
    const ctx = await orig.apply(this, args)
    await ctx.addInitScript((key) => {
      try { localStorage.setItem(key, '1') } catch { /* opak köken */ }
    }, STARTER_TOUR_KEY)
    return ctx
  }
}

export const test = base.extend<object, { _noTour: void }>({
  _noTour: [async ({ browser }, use) => { patch(browser); await use() }, { scope: 'worker', auto: true }],
})
export { expect }

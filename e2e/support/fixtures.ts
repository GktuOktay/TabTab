import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test as base, type BrowserContext, type Page } from '@playwright/test'
import { CeoApi } from './ceo-api.js'
import { CEO_RATE_PER_MIN } from './stack.js'

interface State {
  storage: Awaited<ReturnType<BrowserContext['storageState']>>
}
export const readState = (): State => JSON.parse(readFileSync(process.env.E2E_STATE!, 'utf8')) as State

// CEO kovası 600 istek/dk (sabit pencere; başlangıcı bilinmez, bu yüzden kayan pencereyle tahmin edilir ve pay geniş tutulur): bütçe düşükse sonraki test pencere açılana kadar bekler.
// Sayaç `globalThis` üzerinde: Playwright her spec dosyası için bu modülü ayrı yükler; modül düzeyinde dizi olsaydı her dosya yalnız kendi
// istek damgalarını görür, işçi sayfasının dinleyicisi ise ilk yüklenen kopyaya yazar ve bütçe hesabı gerçeğin çok altında kalırdı (429).
// Kurulum (global-setup) istekleri de CEO kovasını tüketir: başlangıç damgası olarak alınır (kısa koşularda pencere hâlâ açıktır).
const shared = globalThis as { __tabtabCeoStamps?: number[] }
const stamps: number[] = (shared.__tabtabCeoStamps ??= JSON.parse(process.env.E2E_SETUP_STAMPS ?? '[]') as number[])
export async function waitForBudget(need = 450): Promise<void> {
  // Kayan pencere sabit pencerenin üst sınırıdır (sabit pencere ≤ son 60 sn): önce bir kez beklemek yetmez (bekleme bitince eski pencere
  // dolmuş olsa da yeni pencere hâlâ yüksek olabilir), bu yüzden bütçe her saniye yeniden hesaplanır.
  for (;;) {
    const now = Date.now()
    const recent = stamps.filter((t) => now - t < 60_000)
    if (recent.length + need <= CEO_RATE_PER_MIN) return
    await new Promise((r) => setTimeout(r, 1_000))
  }
}

/**
 * CEO kovası dolunca ekran "Yeniden dene" gösterir. Sabit bekleme yerine kovanın açılması sorgulanır: düğme kayboluncaya
 * dek (en çok `timeout`) yeniden yüklenir. Düğme hiç kaybolmazsa süre dolunca beklenen durum (`false`) başarısız olur.
 */
export async function settleBudget(page: Page, path: string, timeout = 60_000): Promise<void> {
  const retry = page.getByRole('button', { name: 'Yeniden dene' })
  await expect
    .poll(
      async () => {
        if (!(await retry.isVisible())) return false
        await page.goto(path)
        return retry.isVisible()
      },
      { message: `${path}: CEO kovası açılmadı`, timeout, intervals: [2_000, 4_000, 8_000] },
    )
    .toBe(false)
}

export interface Fixtures {
  /** CEO oturumlu sayfa (ekran eylemleri bunda yapılır). Tüm testlerde aynı sayfa ve oturum. */
  ceo: Page
}
export interface WorkerFixtures {
  origin: string
  /** CEO oturumlu işçi sayfası (parola girişiyle açılmış oturum; tek kopya). */
  ceoPage: Page
  /** Aynı sayfada REST istemcisi (tohum veri ve doğrulama); ekranla aynı oturum: müşteri görünümü ikisinde de geçerlidir. */
  api: CeoApi
}

// Tek sayfa + tek oturum (ADR-0008: parola oturumu; imza/onay oturumla yapılır, WebAuthn yok). İşçi kapanırken oturum
// dosyaya geri yazılır (hata sonrası yeni işçi sürdürür).
export const test = base.extend<Fixtures, WorkerFixtures>({
  baseURL: async ({}, use) => use(process.env.E2E_ORIGIN!), // eslint-disable-line no-empty-pattern
  origin: [async ({}, use) => use(process.env.E2E_ORIGIN!), { scope: 'worker' }], // eslint-disable-line no-empty-pattern
  ceoPage: [
    async ({ browser, origin }, use) => {
      const s = readState()
      const context = await browser.newContext({ baseURL: origin, storageState: s.storage })
      const page = await context.newPage()
      page.on('request', (r) => {
        if (r.url().includes('/api/v1/')) stamps.push(Date.now())
      })
      await page.goto('/healthz')
      await use(page)
      writeFileSync(process.env.E2E_STATE!, JSON.stringify({ ...s, storage: await context.storageState().catch(() => s.storage) }))
      await context.close()
    },
    { scope: 'worker' },
  ],
  api: [async ({ ceoPage }, use) => use(new CeoApi(ceoPage)), { scope: 'worker' }],
  ceo: async ({ ceoPage, viewport }, use) => {
    await waitForBudget()
    await ceoPage.goto('/healthz')
    // Tek sayfa tüm testlerde paylaşılır: önceki testin açık bıraktığı sohbet kutuları (localStorage) düğmeleri örtmesin.
    await ceoPage.evaluate(() => localStorage.removeItem('tabtab.chatdock.v1'))
    // Görünüm alanı da paylaşılır: dar ekran deneyen test (375px) sonrakileri mobil düzende bırakmasın.
    if (viewport) await ceoPage.setViewportSize(viewport)
    await use(ceoPage)
  },
})
export { expect } from '@playwright/test'

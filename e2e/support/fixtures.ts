import { readFileSync, writeFileSync } from 'node:fs'
import { test as base, type BrowserContext, type Page } from '@playwright/test'
import { CeoApi } from './ceo-api.js'
import { addAuthenticator, type VirtualCredential } from './webauthn.js'

interface State {
  credentials: VirtualCredential[]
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
    if (recent.length + need <= 600) return
    await new Promise((r) => setTimeout(r, 1_000))
  }
}

export interface Fixtures {
  /** CEO oturumlu sayfa (ekran eylemleri bunda yapılır). Tüm testlerde aynı sayfa: sanal authenticator sayfaya bağlıdır. */
  ceo: Page
}
export interface WorkerFixtures {
  origin: string
  /** CEO oturumlu işçi sayfası + sanal authenticator (tek kopya). */
  ceoPage: Page
  /** Aynı sayfada REST istemcisi (tohum veri ve doğrulama); ekranla aynı oturum: müşteri görünümü ikisinde de geçerlidir. */
  api: CeoApi
}

// Tek authenticator + tek sayfa + tek oturum: sanal authenticator CDP ile sayfaya bağlanır ve sunucu `signCount` gerilemesini
// reddeder, bu yüzden passkey kopyalanmaz. İşçi kapanırken sayaç dosyaya geri yazılır (hata sonrası yeni işçi sürdürür).
export const test = base.extend<Fixtures, WorkerFixtures>({
  baseURL: async ({}, use) => use(process.env.E2E_ORIGIN!), // eslint-disable-line no-empty-pattern
  origin: [async ({}, use) => use(process.env.E2E_ORIGIN!), { scope: 'worker' }], // eslint-disable-line no-empty-pattern
  ceoPage: [
    async ({ browser, origin }, use) => {
      const s = readState()
      const context = await browser.newContext({ baseURL: origin, storageState: s.storage })
      const page = await context.newPage()
      const auth = await addAuthenticator(context, page)
      for (const c of s.credentials) await auth.add(c)
      page.on('request', (r) => {
        if (r.url().includes('/api/v1/')) stamps.push(Date.now())
      })
      await page.goto('/healthz')
      await use(page)
      writeFileSync(process.env.E2E_STATE!, JSON.stringify({ ...s, credentials: await auth.credentials().catch(() => s.credentials), storage: await context.storageState().catch(() => s.storage) }))
      await context.close()
    },
    { scope: 'worker' },
  ],
  api: [async ({ ceoPage }, use) => use(new CeoApi(ceoPage)), { scope: 'worker' }],
  ceo: async ({ ceoPage }, use) => {
    await waitForBudget()
    await ceoPage.goto('/healthz')
    await use(ceoPage)
  },
})
export { expect } from '@playwright/test'

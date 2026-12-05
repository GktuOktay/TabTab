import { defineConfig, devices } from '@playwright/test'

// E2E (spec-0001 T-31): yalnız Chromium + sanal WebAuthn authenticator (kurul kararı). Tek işçi: tek sunucu, tek passkey.
export default defineConfig({
  testDir: './tests',
  globalSetup: './global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  // CEO istek bütçesi (600/dk) bekleme süresi `ceo` fixture kurulumunda geçer ve test süresinden sayılır: bekleme (≤60 sn) + test payı.
  timeout: 150_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    // Yük altında tek yeniden deneme (CI) izle: ilk yeniden denemede iz kaydı, başarısızlıkta saklanır.
    trace: process.env.CI ? 'on-first-retry' : 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'chromium', testIgnore: [/perf\//, /mobile\//, /webkit\//], use: { ...devices['Desktop Chrome'] } },
    // Mobil: iPhone 13 görünüm alanı ve dokunma, ama yalnız Chromium (kurulu tarayıcı; WebKit kurulu değil).
    { name: 'mobile', testMatch: /mobile\/.*\.spec\.ts/, use: { browserName: 'chromium', viewport: { width: 390, height: 844 }, userAgent: devices['iPhone 13'].userAgent, deviceScaleFactor: 3, isMobile: true, hasTouch: true } },
    // Spec 0010: WebKit/Safari yerel (http) oturum çerezi; yalnız webkit/ altındaki testler.
    { name: 'webkit', testMatch: /webkit\/.*\.spec\.ts/, use: { ...devices['Desktop Safari'] } },
    // Q-1 (spec-0001 kapı raporu): 5 bin kayıtlı Pano ölçümü. Ayrı proje; öteki testlerin sayaçlarını bozmasın diye onlardan sonra koşar.
    { name: 'perf', testMatch: /perf\/.*\.spec\.ts/, dependencies: process.env.E2E_PERF_ONLY ? [] : ['chromium'], use: { ...devices['Desktop Chrome'] } },
  ],
})

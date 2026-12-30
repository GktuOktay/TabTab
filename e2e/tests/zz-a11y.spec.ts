import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { test, expect, settleBudget } from '../support/fixtures.js'
import { BODY_V1, projectCode } from '../support/seed.js'

// Erişilebilirlik (WCAG 2.0/2.1 A + AA): ana ekranlar açık ve koyu temada taranır; yalnız ciddi (serious) ve kritik (critical) ihlaller başarısız sayılır.
const ROUTES = ['/', '/isler', '/isler?v=kanban', '/sorular', '/kararlar', '/specler', '/onaylar', '/belgeler', '/mimari', '/ara', '/ayarlar', '/yardim']
const SCHEMES = ['light', 'dark'] as const

for (const scheme of SCHEMES) {
  for (const path of ROUTES) {
    test(`a11y ${path} (${scheme}): ciddi/kritik ihlal yok`, async ({ ceo }) => {
      test.setTimeout(150_000)
      await ceo.emulateMedia({ colorScheme: scheme })
      try {
        await ceo.goto(path)
        await settleBudget(ceo, path)
        // Yardım, uygulama kabuğunun (üst çubuk "Hesap") dışında bağımsız rota: hazır olma işareti sayfa başlığıdır.
        const ready = path === '/yardim' ? ceo.getByRole('heading', { name: 'Yardım' }).first() : ceo.getByRole('button', { name: 'Hesap' })
        await expect(ready).toBeVisible()
        await ceo.waitForLoadState('networkidle')

        const results = await new AxeBuilder({ page: ceo }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
        const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
        const report = bad.map((v) => `[${v.impact}] ${v.id}: ${v.help} -> ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`)
        expect(report, `${path} (${scheme})`).toEqual([])
      } finally {
        await ceo.emulateMedia({ colorScheme: null })
      }
    })
  }
}

async function expectNoSeriousViolations(page: Page, label: string) {
  await page.waitForLoadState('networkidle')
  // Açılış geçişi bitmeden taranan yarı saydam pencere sahte kontrast bulgusu üretir.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))))
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(bad.map((v) => `[${v.impact}] ${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`), label).toEqual([])
}

// Kayıt kimliği ya da bir tıklama isteyen yüzeyler sabit listede değil.
test('a11y imza kartları, token penceresi, ajan adımı, eski kapı işareti (açık ve koyu): ciddi/kritik ihlal yok', async ({ ceo, api }) => {
  test.setTimeout(150_000)
  const code = projectCode('AS')
  const p = await api.project(code)
  const spec = await api.spec(p.id, 2, `A11y ${code}`, BODY_V1)
  const agent = await api.agent(`a11y-${code.toLowerCase()}`, ['read'])
  // API eski kapı yazarı üretemez: işaret, spec yanıtı testte değiştirilerek gösterilir.
  const legacySpec = `**/api/v1/specs/${spec.id}`
  try {
    for (const scheme of SCHEMES) {
      await ceo.emulateMedia({ colorScheme: scheme })
      for (const [path, card] of [[`/projeler/${p.id}?t=git`, 'Spec imza kaynağı'], [`/specler/${spec.id}`, 'Git imzası']] as const) {
        await ceo.goto(path)
        await expect(ceo.getByRole('region', { name: card })).toBeVisible()
        await expectNoSeriousViolations(ceo, `${path} (${scheme})`)
      }

      await ceo.goto('/ayarlar?t=ajanlar')
      await ceo.getByRole('region', { name: `Ajan ${agent.id}` }).or(ceo.getByLabel(`Ajan ${agent.id}`, { exact: true })).getByRole('button', { name: 'Token oluştur' }).click()
      await expect(ceo.getByRole('dialog', { name: `${agent.id}: token oluştur` })).toBeVisible()
      await expectNoSeriousViolations(ceo, `token penceresi (${scheme})`)

      await ceo.goto('/baslangic?s=ajan')
      await expect(ceo.getByRole('button', { name: "Claude'u bağla" })).toBeVisible()
      await expectNoSeriousViolations(ceo, `ajan adımı (${scheme})`)

      await ceo.route(legacySpec, async (route) => {
        const res = await route.fetch()
        await route.fulfill({ response: res, json: { ...(await res.json()), gateTokens: { appsec: '01ARZ3NDEKTSV4RRFFQ69G5FAV' }, gateAgents: { appsec: 'appsec' } } })
      })
      await ceo.goto(`/specler/${spec.id}`)
      await expect(ceo.getByText('Eski kapı yetkisiyle yazıldı')).toBeVisible()
      await expectNoSeriousViolations(ceo, `eski kapı işareti (${scheme})`)
      await ceo.unroute(legacySpec)
    }
  } finally {
    await ceo.unroute(legacySpec)
    await ceo.emulateMedia({ colorScheme: null })
  }
})

import AxeBuilder from '@axe-core/playwright'
import { test, expect } from '../support/fixtures.js'

// Erişilebilirlik (WCAG 2.0/2.1 A + AA): ana ekranlar açık ve koyu temada taranır; yalnız ciddi (serious) ve kritik (critical) ihlaller başarısız sayılır.
const ROUTES = ['/', '/isler', '/isler?v=kanban', '/sorular', '/kararlar', '/specler', '/onaylar', '/sohbet', '/belgeler', '/mimari', '/ara', '/ayarlar', '/yardim']
const SCHEMES = ['light', 'dark'] as const

for (const scheme of SCHEMES) {
  for (const path of ROUTES) {
    test(`a11y ${path} (${scheme}): ciddi/kritik ihlal yok`, async ({ ceo }) => {
      test.setTimeout(150_000)
      await ceo.emulateMedia({ colorScheme: scheme })
      try {
        await ceo.goto(path)
        for (let i = 0; i < 3 && (await ceo.getByRole('button', { name: 'Yeniden dene' }).isVisible()); i++) {
          await ceo.waitForTimeout(20_000)
          await ceo.goto(path)
        }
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

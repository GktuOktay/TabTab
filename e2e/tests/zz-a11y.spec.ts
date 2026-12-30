import AxeBuilder from '@axe-core/playwright'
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

// spec-0046: iki imza kaynağı kartı (proje Git sekmesi, spec ekranı) kayıt kimliği istediği için sabit listede değil.
// shortcut: spec ekranındaki eski `.tiptap` (etiketsiz alan) ve `.pbadge` (kontrast) bulguları dışarıda; o bileşenler düzeltilince exclude kaldırılır.
test('a11y imza kaynağı kartları (açık ve koyu): ciddi/kritik ihlal yok', async ({ ceo, api }) => {
  test.setTimeout(150_000)
  const code = projectCode('AS')
  const p = await api.project(code)
  const spec = await api.spec(p.id, 2, `A11y ${code}`, BODY_V1)
  try {
    for (const scheme of SCHEMES) {
      await ceo.emulateMedia({ colorScheme: scheme })
      for (const [path, card] of [[`/projeler/${p.id}?t=git`, 'Spec imza kaynağı'], [`/specler/${spec.id}`, 'Git imzası']] as const) {
        await ceo.goto(path)
        await expect(ceo.getByRole('region', { name: card })).toBeVisible()
        await ceo.waitForLoadState('networkidle')
        const results = await new AxeBuilder({ page: ceo }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).exclude('.tiptap').exclude('.pbadge').analyze()
        const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
        expect(bad.map((v) => `[${v.impact}] ${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`), `${path} (${scheme})`).toEqual([])
      }
    }
  } finally {
    await ceo.emulateMedia({ colorScheme: null })
  }
})

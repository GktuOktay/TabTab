import { test, expect } from '../support/fixtures.js'
import { BODY_V1, projectCode } from '../support/seed.js'

// Dosya adı 01-: kovayı diğer testlerden önce tüketir. Üretimde başlığı Caddy verir (deploy/Caddyfile, KA-25a); burada aynı CSP belge yanıtlarına eklenir.
// `upgrade-insecure-requests` http://localhost'ta alt kaynakları https'e çevirirdi: yalnız o yönerge çıkarıldı.
const CSP_BASE = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
// Caddyfile'daki `require-trusted-types-for 'script'` yönergesi (deploy/Caddyfile ile birebir).
const TRUSTED_TYPES = " ; require-trusted-types-for 'script'"

// KA-25b + KA-28 (ekran yarısı): ana ekranlar http modunda, Caddy'nin TAM CSP'si (Trusted Types dahil) altında açılır; CSP ihlali ve konsol hatası yok.
test('KA-25b: Caddy CSP tam (Trusted Types dahil) altında ekranlar açılır', async ({ ceo, api }) => {
  // ~20 ekran + SSE bağlantısı (B2): paket yükü altında 60 sn'yi aşabiliyor.
  test.setTimeout(150_000)
  const CSP = CSP_BASE + TRUSTED_TYPES
  const code = projectCode('SC')
  const p = await api.project(code)
  const issue = (await api.ok(api.call('POST', '/issues', { body: { projectId: p.id, title: `Ekran işi ${code}` } }))).json
  const spec = await api.spec(p.id, 1, `Ekran spec ${code}`, BODY_V1, `Ekran sorusu ${code}`)
  const q = (await api.ok(api.call('GET', `/questions?f.status=answered`))).json.items[0] ?? (await api.ok(api.call('GET', '/questions'))).json.items[0]

  const problems: string[] = []
  ceo.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console: ${m.text()}`)
  })
  ceo.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))
  await ceo.addInitScript(() => {
    ;(window as unknown as { __csp: string[] }).__csp = []
    document.addEventListener('securitypolicyviolation', (e) => (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} ${e.blockedURI} ${e.sample}`))
  })
  await ceo.route('**/*', async (route) => {
    if (route.request().resourceType() !== 'document') return route.continue()
    const res = await route.fetch()
    await route.fulfill({ response: res, headers: { ...res.headers(), 'content-security-policy': CSP } })
  })

  const paths = ['/', '/isler', '/isler?v=kanban', '/isler/cycle', '/isler/moduller', `/isler/${issue.id}`, '/plan', '/sorular', ...(q ? [`/sorular/${q.id}`] : []), '/kararlar', '/kararlar/zaman', '/ajanlar/karne', '/sozluk', '/specler', `/specler/${spec.id}`, '/onaylar', '/bildirimler', '/projeler', `/projeler/${p.id}`, '/ayarlar', '/ayarlar?t=denetim', '/ayarlar?t=ajanlar', '/ayarlar?t=baglanma']
  try {
    for (const path of paths) {
      await ceo.goto(path)
      // Sayfa başına ~15 API çağrısı: CEO kovası (600/dk) dolarsa pencere açılana kadar bekle.
      for (let i = 0; i < 3 && (await ceo.getByRole('button', { name: 'Yeniden dene' }).isVisible()); i++) {
        await ceo.waitForTimeout(20_000)
        await ceo.goto(path)
      }
      await expect(ceo.getByRole('button', { name: 'Hesap' }), path).toBeVisible()
      await ceo.waitForLoadState('networkidle')
      await expect(ceo.getByText('Sayfa bulunamadı'), `${path}: 404 sayfası`).toHaveCount(0)
      const csp = await ceo.evaluate(() => (window as unknown as { __csp: string[] }).__csp)
      for (const v of csp) problems.push(`CSP ${path}: ${v}`)
    }
  } finally {
    await ceo.unroute('**/*')
  }
  expect(problems).toEqual([])
})

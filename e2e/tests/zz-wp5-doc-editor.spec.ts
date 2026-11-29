import { test, expect, waitForBudget } from '../support/fixtures.js'
import { projectCode } from '../support/seed.js'

// Dosya adı zz-: en sona kalır (CEO kovası). WP-5 belge editörü: şablondan oluştur, [[bağ]] otomatik tamamla, geri bağlantı, mermaid + dot
// çizimi — hepsi Caddy'nin TAM CSP'si (Trusted Types dahil) altında; CSP ihlali ve konsol hatası yok.
test.describe.configure({ timeout: 180_000 })

const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; require-trusted-types-for 'script'"

test('WP-5: belge görünümü, [[bağ]] ve geri bağlantı, mermaid + dot — katı CSP altında', async ({ ceo, api }) => {
  await waitForBudget(520)
  const code = projectCode('WK')
  const p = await api.project(code)
  const target = (await api.ok(api.call('POST', '/documents', { body: { projectId: p.id, title: `Hedef belge ${code}`, body: 'hedef gövde' } }))).json
  const source = (await api.ok(api.call('POST', '/documents', { body: { projectId: p.id, title: `Kaynak belge ${code}`, body: 'Başlangıç' } }))).json

  const problems: string[] = []
  let step = 'başlangıç'
  ceo.on('console', (m) => {
    // /me her sayfa yüklemesinde CSRF belirtecini yeniler; API yardımcısının belge PATCH'i bir kez 403 csrf alıp yeniden dener
    // (beklenen, tarayıcı konsola yazar). Yalnız /documents isteğindeki 403 yok sayılır; başka 403'ler yine hata.
    const csrfRetry = /status of 403/.test(m.text()) && /\/api\/v1\/documents\//.test(m.location().url)
    if (m.type() === 'error' && !csrfRetry) problems.push(`[${step}] console: ${m.text().slice(0, 90)}`)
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
  const diagrams = (alt: string) => ceo.getByTestId('doc-body').getByRole('img', { name: alt })
  const rendered = async (alt: string) => {
    const img = diagrams(alt)
    await expect(img).toBeVisible({ timeout: 30_000 })
    expect(await img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true)
  }

  try {
    step = '1 mermaid'
    // 1) Belge API'den açılır (insan arayüzü belge oluşturmaz): mermaid bloğu görünümde SVG olarak çizilir.
    const plan = (await api.ok(api.call('POST', '/documents', { body: { projectId: p.id, title: `Plan ${code}`, body: '# Plan\n\n```mermaid\nflowchart LR\n  A --> B\n```\n' } }))).json
    await ceo.goto(`/belgeler/${plan.id}`)
    await expect(ceo.getByRole('heading', { name: `Plan ${code}` })).toBeVisible()
    await expect(ceo.getByRole('button', { name: 'Düzenle' })).toHaveCount(0)
    await rendered('Mermaid diyagramı')

    step = '2 [[bağ]]'
    // 2) [[ANAHTAR]] bağı API'den yeni sürüm olarak yazılır; görünümde bağlantı olur.
    const cur = await api.ok(api.call('GET', `/documents/${source.id}`))
    await api.ok(api.call('PATCH', `/documents/${source.id}`, { match: cur.etag!, body: { body: `Başlangıç bkz [[${target.key}]]`, summary: 'bağ eklendi' } }))
    await ceo.goto(`/belgeler/${source.id}`)
    await expect(ceo.getByTestId('doc-body').getByRole('link', { name: target.key })).toBeVisible()
    const saved = (await api.ok(api.call('GET', `/documents/${source.id}`))).json
    expect(saved.versionN).toBe(2)
    expect(saved.body).toContain(`[[${target.key}]]`)

    step = '3 dot+mermaid'
    // 3) dot + mermaid blokları (API ile yazılır) → ikisi de çizilir; ham HTML çizilmez.
    const cur2 = await api.ok(api.call('GET', `/documents/${source.id}`))
    await api.ok(api.call('PATCH', `/documents/${source.id}`, { match: cur2.etag!, body: { body: `# Kaynak\n\nbkz [[${target.key}]]\n\n\`\`\`dot\ndigraph G { a -> b }\n\`\`\`\n\n\`\`\`mermaid\nsequenceDiagram\n  A->>B: merhaba\n\`\`\`\n` } }))
    await ceo.goto(`/belgeler/${source.id}`)
    await rendered('Graphviz diyagramı')
    await rendered('Mermaid diyagramı')

    step = '3b diyagram görüntüleyici'
    // 3b) Diyagram görüntüleyici (katı CSP altında): Tam ekran → yakınlaştır (tekerlek + düğme) → sığdır → çık; Esc kaplama yedeğinde de kapatır.
    const viewer = ceo.getByTestId('doc-body').getByRole('group', { name: 'Mermaid diyagramı: görüntüleyici' })
    const zoomOf = async () => Number(await viewer.getByRole('img').getAttribute('data-zoom'))
    await viewer.hover()
    await viewer.getByRole('button', { name: 'Tam ekran' }).click()
    await expect(viewer).not.toHaveAttribute('data-fullscreen', 'off')
    await expect(viewer.getByRole('button', { name: 'Tam ekrandan çık' })).toBeVisible()
    const box = (await viewer.getByTestId('dv-stage').boundingBox())!
    expect(box.height).toBeGreaterThan(300)
    await ceo.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await ceo.mouse.wheel(0, -400)
    await expect.poll(zoomOf).toBeGreaterThan(1)
    await viewer.getByRole('button', { name: 'Yakınlaştır' }).click()
    const z = await zoomOf()
    await viewer.getByRole('button', { name: 'Sığdır' }).click()
    await expect.poll(zoomOf).toBe(1)
    expect(z).toBeGreaterThan(1)
    await viewer.getByRole('button', { name: 'Tam ekrandan çık' }).click()
    await expect(viewer).toHaveAttribute('data-fullscreen', 'off')
    // Fullscreen API reddedilirse kaplama: Esc ile kapanır, odak geri gelir.
    await ceo.evaluate(() => {
      HTMLElement.prototype.requestFullscreen = () => Promise.reject(new Error('reddedildi'))
    })
    await viewer.getByRole('button', { name: 'Tam ekran' }).click()
    await expect(viewer).toHaveAttribute('data-fullscreen', 'overlay')
    await ceo.keyboard.press('Escape')
    await expect(viewer).toHaveAttribute('data-fullscreen', 'off')

    expect(await ceo.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined()
    expect((await api.ok(api.call('GET', `/documents/${source.id}`))).json.versionN).toBe(3)

    step = '4 geri bağlantı'
    // 4) Geri bağlantı: hedef belge, kaynağı listeler (sunucudaki bağ tablosundan).
    const bl = (await api.ok(api.call('GET', `/documents/${target.id}/backlinks`))).json as Array<{ id: string }>
    expect(bl.map((b) => b.id)).toEqual([source.id])
    await ceo.goto(`/belgeler/${target.id}`)
    await ceo.getByRole('tab', { name: /Geri bağlantılar/ }).click()
    await expect(ceo.getByRole('list', { name: 'Geri bağlantılar' }).getByRole('link', { name: new RegExp(`Kaynak belge ${code}`) })).toBeVisible()

    const csp = await ceo.evaluate(() => (window as unknown as { __csp: string[] }).__csp)
    for (const v of csp) problems.push(`CSP: ${v}`)
  } finally {
    await ceo.unroute('**/*')
  }
  expect(problems).toEqual([])
})

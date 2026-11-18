import { test, expect, waitForBudget } from '../support/fixtures.js'
import { projectCode } from '../support/seed.js'

// Dosya adı zz-: en sona kalır (CEO kovası 600/dk; önceki testlerin penceresini tüketmez). Her test başında ek pay beklenir.
// B3 (spec-0003 KA-B3-5, KA-B3-1, KA-B3-7): proje logosu arayüzden yüklenir ve gösterilir; yasak dosya türü 422; belge sürüm farkı
// ekranda; arama müşteri görünümünde iç kaydı hiç göstermez (API ve komut paleti).

// Fixture kurulumundaki bütçe beklemesi (en çok ~61 sn) de test süresine sayılır.
test.describe.configure({ timeout: 180_000 })

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const b64 = (s: string) => Buffer.from(s).toString('base64')
const errs = (j: { errors?: Array<{ path: string; message: string }> }) => j.errors ?? []

test('B3: proje logosu arayüzden yüklenir ve görünür; yasak türler 422; SVG süzülür', async ({ ceo, api }) => {
  await waitForBudget(520)
  const code = projectCode('LG')
  const p = await api.project(code)

  // Arayüz: proje düzenle → logo dosyası → kaydet (tarayıcı kare kırpar, PNG gider, sunucu içerikten doğrular).
  await ceo.goto(`/projeler/${p.id}`)
  await ceo.getByRole('button', { name: /düzenle/i }).first().click()
  const dialog = ceo.getByRole('dialog', { name: /Proje bilgilerini düzenle/ })
  await dialog.getByLabel('Logo dosyası').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from(PNG_B64, 'base64') })
  await dialog.getByRole('button', { name: 'Kaydet' }).click()
  await expect(dialog).toBeHidden()

  let logo = ''
  await expect
    .poll(async () => {
      logo = (await api.call('GET', `/projects/${p.id}`)).json.logo ?? ''
      return logo
    })
    .toMatch(/^\/api\/v1\/files\/[0-9a-f]{64}$/)
  await ceo.reload()
  const img = ceo.locator('img[src^="/api/v1/files/"]').first()
  await expect(img).toBeVisible()
  expect(await img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0)
  // Sunucu başlıkları: içerikten doğrulanmış tür, nosniff, sandbox CSP.
  const h = await ceo.evaluate(async (u) => {
    const r = await fetch(u)
    return { type: r.headers.get('content-type'), nosniff: r.headers.get('x-content-type-options'), csp: r.headers.get('content-security-policy') }
  }, logo)
  expect(h).toMatchObject({ type: 'image/png', nosniff: 'nosniff' })
  expect(h.csp).toContain('sandbox')

  // Yasak türler: yürütülebilir, HTML, uzantı-içerik uyuşmazlığı → 422 validation_failed.
  const forbidden: Array<[string, string, string]> = [
    ['yurutulebilir.exe', Buffer.concat([Buffer.from('MZ'), Buffer.alloc(64)]).toString('base64'), 'forbidden_file_type'],
    ['sayfa.html', b64('<!doctype html><script>alert(1)</script>'), 'forbidden_file_type'],
    ['resim.png', b64('MZ' + '\0'.repeat(64)), 'forbidden_file_type'],
    ['logo.jpg', PNG_B64, 'type_mismatch'],
  ]
  for (const [name, base64, code422] of forbidden) {
    const r = await api.upload(`/projects/${p.id}/logo`, { name, base64 })
    expect([name, r.status, r.json.code, errs(r.json)]).toEqual([name, 422, 'validation_failed', [{ path: 'file', message: code422 }]])
  }
  expect((await api.call('GET', `/projects/${p.id}`)).json.logo).toBe(logo)

  // SVG logo süzülür.
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4" onload="alert(1)"><script>alert(1)</script><rect width="4" height="4" fill="#0c66e4"/></svg>'
  const up = await api.upload(`/projects/${p.id}/logo`, { name: 'logo.svg', base64: b64(svg) })
  expect(up.status, JSON.stringify(up.json)).toBe(200)
  expect(up.json.file).toMatchObject({ mime: 'image/svg+xml', sanitized: true })
  const served = await ceo.evaluate(async (u) => (await fetch(u)).text(), up.json.logo as string)
  expect(served).toContain('<rect')
  expect(served).not.toMatch(/script|onload/)
})

test('B3: belge sürüm farkı ekranda; ham HTML süzülür ve düz metin görünür', async ({ ceo, api }) => {
  await waitForBudget(520)
  const code = projectCode('DF')
  const p = await api.project(code)
  const created = await api.ok(api.call('POST', '/documents', { body: { projectId: p.id, title: `Plan ${code}`, body: 'ilk satır\nortak satır\nsilinecek satır' } }))
  const id = created.json.id as string
  const edit = await api.ok(api.call('PATCH', `/documents/${id}`, { match: created.etag!, body: { body: 'ilk satır\nortak satır\neklenen satır\n<script>window.__pwned = 1</script>', summary: 'ikinci' } }))
  expect(edit.json.versionN).toBe(2)
  expect(edit.json.body).not.toContain('<script')

  // API: iki sürüm arasındaki fark
  const diff = (await api.ok(api.call('GET', `/documents/${id}/diff?from=1&to=2`))).json
  expect(diff).toMatchObject({ from: 1, to: 2, added: 2, removed: 1 })

  // Ekran: Sürümler sekmesi satır farkını gösterir
  await ceo.goto(`/belgeler/${id}`)
  await expect(ceo.getByTestId('doc-body')).toContainText('ortak satır')
  await ceo.getByRole('tab', { name: /Sürümler/ }).click()
  const view = ceo.getByRole('group', { name: 'Sürüm farkı' })
  await expect(view).toBeVisible()
  await expect(view.locator('.del')).toContainText('silinecek satır')
  await expect(view.locator('.add').first()).toContainText('eklenen satır')
  expect(await ceo.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined()
  await expect(ceo.locator('script:not([src])').filter({ hasText: '__pwned' })).toHaveCount(0)
})

test('B3: arama müşteri görünümünde iç kaydı göstermez (API ve komut paleti)', async ({ ceo, api }) => {
  await waitForBudget(520)
  const code = projectCode('SQ')
  const p = await api.project(code, `Açık proje ${code}`)
  await api.setVisibility('projects', p.id, 'customer')
  const WORD = `zebrakuyruk${code.toLowerCase()}`
  const pub = (await api.ok(api.call('POST', '/documents', { body: { projectId: p.id, title: `Açık plan ${WORD}`, body: 'müşteriye açık', visibility: 'customer' } }))).json
  await api.ok(api.call('POST', '/documents', { body: { projectId: p.id, title: `İç not ${WORD}`, body: `gizli ${WORD}` } }))
  await api.ok(api.call('POST', '/issues', { body: { projectId: p.id, title: `İç iş ${WORD}` } }))

  const search = async () => (await api.ok(api.call('GET', `/search?q=${WORD}`))).json as { items: Array<{ type: string; id: string; title: string; snippet: string }>; total: number }
  const all = await search()
  expect(all.total).toBe(3)
  expect(all.items.map((i) => i.type).sort()).toEqual(['document', 'document', 'issue'])

  await ceo.goto('/')
  await ceo.waitForLoadState('networkidle')
  await ceo.getByRole('switch', { name: 'Müşteri görünümü' }).click()
  try {
    await expect.poll(async () => (await api.call('GET', '/me')).json.customerView).toBe(true)
    const cv = await search()
    expect(cv.items.map((i) => i.id)).toEqual([pub.id])
    expect(cv.total).toBe(1)
    expect(JSON.stringify(cv)).not.toMatch(/İç not|İç iş|gizli/)

    // Komut paleti: sunucu araması aynı süzgeçle çalışır
    await ceo.keyboard.press('Control+k')
    await ceo.getByRole('combobox', { name: 'Komut ara' }).fill(WORD)
    const palette = ceo.getByRole('dialog', { name: 'Komut paleti' })
    await expect(palette.getByRole('option', { name: new RegExp(`Açık plan ${WORD}`) })).toBeVisible()
    expect((await palette.getByRole('option').allInnerTexts()).join('|')).not.toMatch(/İç not|İç iş/)
    await ceo.keyboard.press('Escape')
  } finally {
    await api.call('PUT', '/me/customer-view', { body: { on: false } })
  }
  // Görünüm kapanınca iç kayıtlar geri gelir
  expect((await search()).total).toBe(3)
})

import AxeBuilder from '@axe-core/playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { type Page } from '@playwright/test'
import { test, expect, waitForBudget } from '../support/fixtures.js'
import { projectCode } from '../support/seed.js'

// Spec 0018 (AC-8, AC-9, REQ-2..5): proje arşivleme, gerçek sunucu + http modunda ön yüz. Dosya adı zz-: CEO kovası sonda.
// Ekran görüntüsü yalnız E2E_SHOTS=<dizin> verilirse alınır (depoya yazılmaz).
test.describe.configure({ timeout: 240_000 })

const SHOTS = process.env.E2E_SHOTS
const CONFIGS = [
  { w: 375, h: 800, scheme: 'light' },
  { w: 375, h: 800, scheme: 'dark' },
  { w: 1280, h: 800, scheme: 'light' },
  { w: 1280, h: 800, scheme: 'dark' },
] as const

async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  for (const c of CONFIGS) {
    await page.setViewportSize({ width: c.w, height: c.h })
    await page.emulateMedia({ colorScheme: c.scheme })
    await page.waitForTimeout(300)
    await page.screenshot({ path: join(SHOTS, `${name}-${c.w}-${c.scheme}.png`), fullPage: false })
  }
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.emulateMedia({ colorScheme: null })
}

async function axe(page: Page, label: string): Promise<void> {
  // axe geçiş ortasındaki rengi okumasın: sonlu animasyon/geçişler bitsin (en çok 5 sn; iptal edilen sayılır).
  await page.evaluate(() => Promise.race([
    Promise.allSettled(document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity).map((a) => a.finished)),
    new Promise((r) => setTimeout(r, 5_000)),
  ]))
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(bad.map((v) => `[${v.impact}] ${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`), label).toEqual([])
}

/** Sayfada etkin yazma denetimi yok: ana alanda etkin düğme/alan adları bu desene uymaz. */
const WRITE = /(yorum ekle$)|^(Kaydet|Gönder|İmzala|İmza|Cevapla|Cevap|Ekle|Yeni|Düzenle|Onayla|Reddet|Karara bağla|Kabul|Sil|Oluştur|Güncelle)/i
async function expectReadOnly(page: Page, label: string, expectWrites = false): Promise<void> {
  const main = page.getByRole('main')
  if (!expectWrites) await expect(main.getByRole('status').filter({ hasText: 'Bu proje arşivde ve salt okunur.' }), `${label}: afiş`).toBeVisible()
  // `:disabled` fieldset içindeki denetimleri de (soru cevap paneli) devre dışı sayar.
  const enabled = await main.locator('button, textarea, input:not([type=hidden])').evaluateAll((els) =>
    els.filter((e) => !e.matches(':disabled') && e.getAttribute('aria-disabled') !== 'true' && !e.hasAttribute('readonly')).map((e) => e.tagName + ':' + (e.getAttribute('aria-label') || (e as HTMLElement).innerText || (e as HTMLInputElement).placeholder || e.tagName).trim().split('\n')[0]),
  )
  if (process.env.E2E_DEBUG) console.log(label, JSON.stringify(enabled))
  const writes = enabled.filter((n) => n.startsWith('TEXTAREA:') || n.startsWith('INPUT:') || WRITE.test(n.replace(/^[A-Z]+:/, '')))
  if (expectWrites) expect(writes, `${label}: pozitif kontrol (etkin projede yazma denetimi var)`).not.toEqual([])
  else expect(writes, `${label}: etkin yazma denetimi`).toEqual([])
}

test('Arşivleme: pencere, bayrak, her yüzeyde gizlenme, salt okunur kayıtlar, geri alma, müşteri görünümü', async ({ ceo, api, origin }) => {
  await waitForBudget(400)
  const code = projectCode('AR')
  const title = `Arsiv projesi ${code}`
  const p = await api.project(code, title)
  const issue = (await api.ok(api.call('POST', '/issues', { body: { projectId: p.id, title: `Is ${code}` } }))).json
  const q = (await api.ok(api.call('POST', '/questions', { body: { projectId: p.id, title: `Acik soru ${code}`, options: [{ label: 'A', pros: 'x', cons: 'y' }, { label: 'B', pros: 'x', cons: 'y' }] } }))).json
  const dec = await api.decision(p.id, `Karar sorusu ${code}`)
  const spec = await api.spec(p.id, 2, `Spec ${code}`, '## Amaç\n\nx\n\n## Kabul ölçütleri\n\n1. a', `Spec karari ${code}`)
  const doc = (await api.ok(api.call('POST', '/documents', { body: { projectId: p.id, title: `Belge ${code}`, body: 'metin' } }))).json
  const records = [
    { name: 'iş', path: `/isler/${issue.key ?? issue.id}` },
    { name: 'soru', path: `/sorular/${q.id}` },
    { name: 'karar', path: `/kararlar/${dec.id}` },
    { name: 'spec', path: `/specler/${spec.id}` },
    { name: 'belge', path: `/belgeler/${doc.id}` },
  ]

  // Önce görünür: palet, kapsam seçici, proje listesi.
  const paletteHits = async (text: string) => {
    await ceo.keyboard.press('Control+k')
    const box = ceo.getByRole('combobox', { name: 'Komut ara' })
    await box.fill(text)
    await ceo.waitForTimeout(800)
    const n = await ceo.getByRole('dialog', { name: 'Komut paleti' }).getByRole('option').filter({ hasText: text }).count()
    await ceo.keyboard.press('Escape')
    return n
  }
  await ceo.goto('/projeler')
  await expect(ceo.getByText(title).first()).toBeVisible({ timeout: 30_000 })
  expect(await paletteHits(code), 'palet (arşivden önce)').toBeGreaterThan(0)

  // Pozitif kontrol: etkin projede aynı denetim yazma denetimi bulur (yoksa salt okunur denetimi hiçbir şey kanıtlamaz).
  for (const r of records.filter((x) => x.name === 'spec' || x.name === 'soru')) {
    await ceo.goto(r.path)
    await ceo.waitForLoadState('networkidle')
    await expectReadOnly(ceo, r.name, true)
  }

  // Pencere: Ayarlar sekmesi, odak Vazgeç, sayılar, Esc, odak tetikleyiciye döner.
  await ceo.goto(`/projeler/${p.id}?t=ayarlar`)
  const trigger = ceo.getByRole('button', { name: 'Arşivle', exact: true })
  await trigger.click()
  const dialog = ceo.getByRole('dialog', { name: 'Projeyi arşivle' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText(/1 açık soru, \d+ bekleyen onay\/imza ve ajanlarca alınmış 0 iş var\./)).toBeVisible()
  await expect(dialog.getByText('Hiçbir kayıt silinmez.', { exact: false })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Vazgeç' })).toBeFocused()
  await ceo.waitForTimeout(600) // açılış animasyonu bitsin (axe geçişteki rengi okur)
  await axe(ceo, 'pencere')
  await shoot(ceo, 'dialog')
  await ceo.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()
  // Vazgeç: arşivlenmez.
  await trigger.click()
  await dialog.getByRole('button', { name: 'Vazgeç' }).click()
  await expect(dialog).toBeHidden()
  expect((await api.call('GET', `/projects/${p.id}`)).json.status).toBe('active')

  const openBefore = (await api.call('GET', '/counters')).json.questions as number
  // Onay: bayrak, afiş, odak gövdede kaybolmaz.
  await trigger.click()
  await dialog.getByRole('button', { name: 'Arşivle', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(ceo.getByText(`${code} arşivlendi.`).first()).toBeVisible()
  const banner = ceo.getByRole('status').filter({ hasText: 'Bu proje arşivde ve salt okunur.' })
  await expect(banner).toBeVisible()
  await expect(ceo.getByRole('button', { name: 'Arşivle', exact: true })).toHaveCount(0)
  await expect(banner.getByRole('button', { name: 'Arşivden çıkar' }), 'başarıdan sonra odak afişteki Arşivden çıkar düğmesinde').toBeFocused()
  await ceo.waitForTimeout(800)
  await axe(ceo, 'afiş')
  await shoot(ceo, 'project-banner')
  expect((await api.call('GET', `/projects/${p.id}`)).json.status).toBe('archived')

  // Yeniden yükleyince de arşivli.
  await ceo.reload()
  await expect(banner).toBeVisible()

  // Yüzeylerden gizlenme.
  await ceo.goto('/projeler')
  await expect(ceo.getByRole('heading', { name: /Projeler/ }).first()).toBeVisible()
  await ceo.waitForLoadState('networkidle')
  await expect(ceo.getByText(title)).toHaveCount(0)
  await ceo.getByRole('button', { name: 'Kapsam', exact: false }).first().click()
  await expect(ceo.getByRole('group', { name: 'Projeler' }).getByText(code, { exact: false })).toHaveCount(0)
  await ceo.keyboard.press('Escape')
  expect(await paletteHits(code), 'palet (arşivden sonra)').toBe(0)
  for (const [path, text] of [['/', code], ['/isler', `Is ${code}`], ['/sorular', `Acik soru ${code}`], ['/specler', `Spec ${code}`], ['/belgeler', `Belge ${code}`]] as const) {
    await ceo.goto(path)
    await ceo.waitForLoadState('networkidle')
    await expect(ceo.getByRole('main')).toBeVisible()
    expect(await ceo.getByRole('main').innerText(), `${path} arşivliyi göstermemeli`).not.toContain(text)
  }
  // Genel sayaç arşivli projeyi saymaz; CEO projeyi adıyla sorunca kendi açık sorusu sayılır (pano ile aynı kural, REQ-4).
  expect((await api.call('GET', '/counters')).json.questions, 'genel sayaç arşivliyi saymamalı').toBe(openBefore - 1)
  expect((await api.call('GET', `/counters?project=${code}`)).json.questions).toBe(1)

  // Süzgeç: açınca rozetli, URL'de kalır.
  await ceo.goto('/projeler')
  await ceo.getByRole('button', { name: 'Arşivlenenleri göster' }).click()
  await expect(ceo.getByText(title).first()).toBeVisible()
  const card = ceo.locator('.pcard').filter({ has: ceo.getByRole('link', { name: title, exact: true }) })
  await expect(card.getByText('Arşivli', { exact: true })).toBeVisible()
  await expect(ceo).toHaveURL(/archived/)
  await axe(ceo, 'süzgeçli liste')
  await shoot(ceo, 'projects-filter')
  await ceo.reload()
  await expect(ceo.getByText(title).first()).toBeVisible()

  // Bağlantıyla proje sayfası: afiş, "Arşivden çıkar" var, Arşivle yok.
  await ceo.goto(`/projeler/${p.id}`)
  await expect(banner).toBeVisible()
  await expect(banner.getByRole('button', { name: 'Arşivden çıkar' })).toBeEnabled()

  // Kayıt sayfaları: afiş + etkin yazma denetimi yok.
  for (const r of records) {
    await ceo.goto(r.path)
    await expect(ceo.getByRole('main')).toBeVisible()
    await ceo.waitForLoadState('networkidle')
    await expectReadOnly(ceo, r.name)
    if (r.name === 'spec') await shoot(ceo, 'record-spec')
  }

  // API: arşivliye doğrudan yazma 409.
  const w = await api.call('POST', '/issues', { body: { projectId: p.id, title: 'yazma' } })
  expect(w.status).toBe(409)
  expect(JSON.stringify(w.json)).toContain('project_archived')

  // Geri alma.
  await ceo.goto(`/projeler/${p.id}`)
  await banner.getByRole('button', { name: 'Arşivden çıkar' }).click()
  await expect(ceo.getByText(`${code} arşivden çıkarıldı. Durumu: Aktif.`).first()).toBeVisible()
  await expect(banner).toHaveCount(0)
  expect(await ceo.evaluate(() => document.activeElement?.tagName), 'arşivden çıkınca odak gövdeye düşmedi').not.toBe('BODY')
  expect((await api.call('GET', `/projects/${p.id}`)).json.status).toBe('active')
  await ceo.goto('/projeler')
  await expect(ceo.getByText(title).first()).toBeVisible()
  await ceo.goto('/isler')
  await expect(ceo.getByText(`Is ${code}`).first()).toBeVisible({ timeout: 30_000 })
  const wOk = await api.call('POST', '/issues', { body: { projectId: p.id, title: 'yazma 2' } })
  expect(wOk.status).toBe(201)
  void origin
})

test('Arşivleme: müşteri görünümünde düğme yok, arşivli proje bulunamadı', async ({ ceo, api }) => {
  await waitForBudget(100)
  const code = projectCode('AM')
  const p = await api.project(code, `Musteri ${code}`)
  await api.setVisibility('projects', p.id, 'customer')
  try {
    await api.ok(api.call('PUT', '/me/customer-view', { body: { on: true } }))
    await ceo.goto(`/projeler/${p.id}?t=ayarlar`)
    await expect(ceo.getByRole('heading', { name: 'Ayarlar' }).first()).toBeVisible()
    await expect(ceo.getByRole('button', { name: 'Arşivle', exact: true })).toHaveCount(0)
    await api.ok(api.call('PUT', '/me/customer-view', { body: { on: false } }))
    const cur = await api.ok(api.call('GET', `/projects/${p.id}`))
    await api.ok(api.call('PATCH', `/projects/${p.id}`, { match: cur.etag!, body: { status: 'archived' } }))
    await api.ok(api.call('PUT', '/me/customer-view', { body: { on: true } }))
    expect((await api.call('GET', `/projects/${p.id}`)).status).toBe(404)
    await ceo.goto(`/projeler/${p.id}`)
    await expect(ceo.getByText('bulunamadı', { exact: false }).first()).toBeVisible()
  } finally {
    await api.call('PUT', '/me/customer-view', { body: { on: false } })
  }
})

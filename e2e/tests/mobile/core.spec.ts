import type { Page } from '@playwright/test'
import { test, expect, waitForBudget } from '../../support/fixtures.js'
import { projectCode } from '../../support/seed.js'

// Mobil (iPhone 13 boyutu, dokunmatik) çekirdek ekranlar: Pano, İşler, soru cevaplama, sohbet, kayıt sohbet kutusu (sayfa),
// diyagram tam ekran araç çubuğu. Her ekranda yatay taşma olmamalı (kök öğenin scrollWidth'i = clientWidth) ve ana öğe görünür olmalı.
// Veri API ile tohumlanır; ekran eylemleri gerçek arayüzde yapılır. Dosya adı mobile/: yalnız `mobile` projesinde koşar.

const BODY = {
  nodes: [
    { id: 'form', label: 'Giriş formu', kind: 'süreç', status: 'done', x: 0, y: 0 },
    { id: 'karar', label: 'Doğrula', kind: 'karar', status: 'doing', x: 220, y: 0 },
    { id: 'son', label: 'Panel', kind: 'süreç', status: 'todo', x: 440, y: 0 },
  ],
  edges: [
    { id: 'e1', source: 'form', target: 'karar' },
    { id: 'e2', source: 'karar', target: 'son', label: 'geçerli' },
  ],
  steps: [{ nodes: ['form'], edges: [], text: 'Önce form doldurulur' }],
}

async function expectNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const m = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }))
  expect(m.scrollWidth, `${label}: yatay taşma`).toBe(m.clientWidth)
}

test.describe.configure({ timeout: 180_000 })

test('mobil çekirdek ekranlar: taşma yok, ana öğeler görünür', async ({ ceo, api }) => {
  await waitForBudget(400)
  const code = projectCode('MB')
  const p = await api.project(code)
  const issue = (await api.ok(api.call('POST', '/issues', { body: { projectId: p.id, title: `Mobil iş ${code}`, body: 'Dar ekran kontrolü.' } }))).json as { id: string; key: string; title: string }
  const q = (await api.ok(api.call('POST', '/questions', { body: { projectId: p.id, title: `Mobil soru ${code}`, body: 'Bağlam', options: [{ label: 'SQLite', pros: 'basit', cons: 'tek yazıcı' }, { label: 'PostgreSQL', pros: 'ölçek', cons: 'işletme' }] } }))).json as { id: string }
  const g = (await api.ok(api.call('POST', '/diagrams', { body: { projectId: p.id, title: `Mobil akış ${code}`, body: BODY } }))).json as { id: string }

  // 1) Pano
  await ceo.goto('/')
  await expect(ceo.getByRole('button', { name: 'Hesap' })).toBeVisible()
  await expectNoHorizontalOverflow(ceo, 'Pano')

  // 2) İşler listesi
  await ceo.goto('/isler')
  await expect(ceo.getByText(issue.title).first()).toBeVisible()
  await expectNoHorizontalOverflow(ceo, 'İşler')

  // 3) Soru cevaplama ekranı: seçenekler görünür, taşma yok
  await ceo.goto(`/sorular/${q.id}`)
  await expect(ceo.getByText(`Mobil soru ${code}`).first()).toBeVisible()
  await expectNoHorizontalOverflow(ceo, 'Soru cevaplama')

  // 4) Sohbet (çekmece düzeni dahil)
  await ceo.goto('/sohbet')
  await expect(ceo.getByRole('heading', { name: 'Sohbet', exact: true })).toBeVisible()
  await expectNoHorizontalOverflow(ceo, 'Sohbet')

  // 5) Kayıt sohbet kutusu: mobilde tam ekran sayfa (sheet) açılır, taşma yok
  await ceo.goto(`/isler/${issue.id}`)
  await ceo.getByRole('button', { name: `Claude'la konuş: İş` }).click()
  const sheet = ceo.getByRole('dialog', { name: `${issue.key} sohbeti` })
  await expect(sheet).toBeVisible()
  await expect(sheet).toHaveAttribute('aria-modal', 'true')
  const box = await sheet.boundingBox()
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(389)
  await expectNoHorizontalOverflow(ceo, 'Kayıt sohbet kutusu')
  await sheet.getByRole('button', { name: `Küçült: ${issue.key}` }).click()
  await expect(sheet).toBeHidden()

  // 6) Diyagram tam ekran: araç çubuğu ekran içinde kalır ve taşma yok
  await ceo.goto(`/mimari?d=${g.id}`)
  await ceo.getByRole('button', { name: 'Tam ekran', exact: true }).click()
  const panel = ceo.getByTestId('canvas-panel')
  await expect(panel).toHaveAttribute('data-fullscreen', /.+/)
  const controls = ceo.locator('.react-flow__controls')
  await expect(controls).toBeVisible()
  const tb = await controls.boundingBox()
  const vw = await ceo.evaluate(() => window.innerWidth)
  expect(tb && tb.x >= 0 && tb.x + tb.width <= vw, 'denetimler ekran dışına taşmıyor').toBe(true)
  await expectNoHorizontalOverflow(ceo, 'Diyagram tam ekran')
})

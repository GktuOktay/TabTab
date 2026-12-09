import { test, expect } from '../support/fixtures.js'

// spec-0012 AC-9: Ayarlar > Yetkiler 375 px'te sayfa yatay kaydırması yapmaz (tablo kabı kendi içinde kayar); üç bölüm görünür.
test('Yetkiler: 375px yatay taşma yok, üç bölüm görünür', async ({ ceo }) => {
  await ceo.setViewportSize({ width: 375, height: 812 })
  await ceo.goto('/ayarlar?t=yetkiler')
  for (const name of ['İnsan', 'Ajan', 'MCP araçları']) await expect(ceo.getByRole('heading', { name, exact: true })).toBeVisible({ timeout: 20_000 })
  const overflow = await ceo.evaluate(() => {
    const el = document.scrollingElement
    return el ? el.scrollWidth - window.innerWidth : 0
  })
  expect(overflow).toBeLessThanOrEqual(0)
})

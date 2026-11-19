import { test, expect, waitForBudget } from '../support/fixtures.js'
import { projectCode } from '../support/seed.js'

// Haftalık CEO özeti: "Şimdi oluştur" -> Raporlar'da "Haftalık özet" süzgeciyle görünür; özet sayfası biten işleri anahtarı ve
// bağlantısıyla listeler; Pano "Bu hafta" kartı canlı sayıyı ve son özet bağlantısını gösterir. Dosya adı zz-: CEO bütçesi en sona.
test.describe.configure({ timeout: 150_000 })

test('haftalık özet: oluştur, Raporlar süzgecinde görün, biten iş listelensin, Pano kartı bağlansın', async ({ ceo, api }) => {
  await waitForBudget(300)
  const code = projectCode('HD')
  const p = await api.project(code)
  const done = p.states.find((s: { slug: string }) => s.slug === 'done').id as string
  const issue = (await api.ok(api.call('POST', '/issues', { body: { projectId: p.id, title: `Bitecek iş ${code}` } }))).json
  await api.ok(api.call('PATCH', `/issues/${issue.id}`, { match: `W/"${issue.id}:${issue.rowVersion}"`, body: { stateId: done } }))

  await ceo.goto('/raporlar')
  await ceo.getByRole('button', { name: 'Şimdi oluştur' }).click()
  await expect(ceo).toHaveURL(/\/raporlar\/haftalik\/[0-9A-Za-z-]+$/)
  const done_ = ceo.getByRole('region', { name: /Tamamlanan işler/ })
  await expect(done_.getByRole('link', { name: issue.key })).toBeVisible()
  await expect(done_.getByText(`Bitecek iş ${code}`)).toBeVisible()
  await expect(ceo.getByRole('heading', { name: /Verilen kararlar/ })).toBeVisible()
  await expect(ceo.getByRole('heading', { name: /Gelecek hafta/ })).toBeVisible()

  // Raporlar: "Haftalık özet" süzgeci özeti listeler; satır özet sayfasını açar.
  await ceo.goto('/raporlar')
  await ceo.getByRole('button', { name: 'Haftalık özet' }).click()
  const row = ceo.getByRole('row', { name: /Haftalık özet \d{4}-W\d{2}/ })
  await expect(row).toBeVisible()
  await row.click()
  await expect(ceo.getByRole('region', { name: /Tamamlanan işler/ }).getByRole('link', { name: issue.key })).toBeVisible()

  // Pano: "Bu hafta" kartı.
  await ceo.goto('/')
  const card = ceo.getByRole('region', { name: 'Bu hafta' })
  await expect(card).toBeVisible()
  await expect(card.getByRole('link', { name: /Son haftalık özet: \d{4}-W\d{2}/ })).toBeVisible()
})

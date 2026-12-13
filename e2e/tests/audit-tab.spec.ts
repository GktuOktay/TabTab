import { test, expect, settleBudget } from '../support/fixtures.js'
import { projectCode } from '../support/seed.js'

// Spec 0020 CB-3/CB-4 (web): Ayarlar > Denetim sunucu sayfalarıyla çalışır. 100'den fazla "addIssueComment" kaydı tohumlanır
// (tek işe yorum: ortak veritabanındaki iş listesi dolmaz, sonraki testler etkilenmez);
// sekme açılır, eylem süzgeci uygulanır, "Daha fazla yükle" ikinci sayfayı ekler. Metinler uydurmadır.
test('denetim sekmesi: eyleme göre süz, ikinci sayfayı yükle', async ({ ceo, api }) => {
  test.setTimeout(150_000)
  const code = projectCode('AU')
  const p = await api.project(code)
  const issue = (await api.ok(api.call('POST', '/issues', { body: { projectId: p.id, title: `Deneme isi ${code}` } }))).json as { id: string }
  for (let start = 0; start < 105; start += 15) {
    await Promise.all(Array.from({ length: 15 }, (_, i) => api.ok(api.call('POST', `/issues/${issue.id}/comments`, { body: { text: `Deneme yorumu ${start + i}` } }))))
  }

  const path = '/ayarlar?t=denetim'
  await ceo.goto(path)
  await settleBudget(ceo, path)
  await expect(ceo.getByText(/Zincir doğrulandı/)).toBeVisible()
  const rows = ceo.locator('table.dt tbody tr')
  await expect(rows).toHaveCount(100)
  await expect(rows.first().locator('td').first()).toHaveText(/\d{4} \d{2}:\d{2}$/) // gün ve saat

  await ceo.getByRole('button', { name: /^Eylem/ }).click()
  await ceo.getByRole('checkbox', { name: /addIssueComment/ }).click()
  await expect(ceo).toHaveURL(/f\.action=addIssueComment/)
  await expect(ceo.getByText(/^100 \/ \d+ kayıt$/)).toBeVisible()
  await expect(rows).toHaveCount(100)
  await expect(rows.first()).toContainText('addIssueComment')

  await ceo.keyboard.press('Escape')
  await ceo.getByRole('button', { name: 'Daha fazla yükle' }).click()
  await expect.poll(() => rows.count()).toBeGreaterThan(100)
  await expect(ceo.getByRole('alert')).toHaveCount(0)
})

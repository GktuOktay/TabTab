import type { Locator } from '@playwright/test'
import { test, expect } from '../support/fixtures.js'
import { BODY_V1, gateAgents, passGates, projectCode } from '../support/seed.js'

const PREF = 'tabtab-tab-kisayollari'
const options = [{ label: 'SQLite', pros: 'basit', cons: 'tek yazıcı' }, { label: 'PostgreSQL', pros: 'ölçek', cons: 'işletme' }]

async function ask(api: import('../support/ceo-api.js').CeoApi, projectId: string, title: string) {
  return (await api.ok(api.call('POST', '/questions', { body: { projectId, title, body: 'Bağlam', options, recommendation: 'SQLite, çünkü basit ve yeterli' } }))).json
}

// Tab turu ipucu testlerde odağı/tıklamayı kapatmasın.
test.beforeEach(async ({ ceo }) => {
  await ceo.evaluate((k) => localStorage.setItem(k, JSON.stringify({ enabled: true, tourSeen: true, skipConfirm: false })), PREF)
})

test('Tab: cevap alanında hayalet öneri görünür, Tab kabul eder, yazmak kapatır', async ({ ceo, api }) => {
  const p = await api.project(projectCode('TG'))
  const q = await ask(api, p.id, 'Hangi veritabanı? (hayalet)')
  await ceo.goto(`/sorular/${q.id}`)
  const box = ceo.getByLabel('Yorum (isteğe bağlı)')
  await expect(box).toHaveAttribute('placeholder', 'SQLite, çünkü basit ve yeterli')
  await expect(ceo.getByText('⇥ öneriyi kabul et')).toBeVisible()

  await box.focus()
  await ceo.keyboard.press('Tab')
  await expect(box).toHaveValue('SQLite, çünkü basit ve yeterli')
  await expect(ceo.getByRole('radio', { name: /SQLite/ })).toBeChecked()
  // Otomatik gönderilmedi.
  expect((await api.ok(api.call('GET', `/questions/${q.id}`))).json.status).toBe('open')

  // Yazmak öneriyi kapatır (yeni sayfa yükü, boş alan).
  await ceo.reload()
  const box2 = ceo.getByLabel('Yorum (isteğe bağlı)')
  await expect(ceo.getByText('⇥ öneriyi kabul et')).toBeVisible()
  await box2.focus()
  await ceo.keyboard.type('x')
  await expect(ceo.getByText('⇥ öneriyi kabul et')).toBeHidden()
  await expect(box2).toHaveValue('x')
})

test('Tab: Pano kuyruğunda Tab soruyu önerilen şıkla cevaplar ve sonraki satıra geçer; imza yalnız pencere açar', async ({ ceo, api, origin }) => {
  const p = await api.project(projectCode('TQ'))
  const g = await gateAgents(api, `tq${Date.now() % 100000}`)
  const spec = await api.spec(p.id, 2, 'Tab imza', BODY_V1)
  await api.submit(spec.id)
  await passGates(origin, spec.id, 1, g.tokens)
  const q1 = await ask(api, p.id, 'Tab sorusu bir')
  const q2 = await ask(api, p.id, 'Tab sorusu iki')

  const list = ceo.getByRole('list', { name: 'Sıradaki kararlar' })
  // Kuyruk sayfalıdır (8): satır görünene dek "Daha fazla göster".
  const reveal = async (row: Locator) => {
    await expect(list).toBeVisible() // kuyruk yüklenene dek bekle (yüklenmemişken satır sayısı 0'dır)
    for (let i = 0; i < 20 && (await row.count()) === 0; i++) {
      const more = ceo.getByRole('button', { name: /Daha fazla göster/ })
      if ((await more.count()) === 0) break // tümü gösteriliyor
      await more.click()
    }
    await expect(row).toBeVisible()
  }
  await ceo.goto('/')
  await expect(ceo.getByText('⇥ öneriyi kabul et · ⇧⇥ geri · ↵ aç')).toBeVisible()
  const sig = list.locator(`li:has(a[href*="${spec.id}"])`)
  await reveal(sig)

  // İmza: Tab yalnız imza penceresini açar; imza atılmaz.
  await sig.focus()
  await ceo.keyboard.press('Tab')
  await expect(ceo.getByRole('dialog').getByRole('button', { name: 'İmzala', exact: true })).toBeVisible()
  expect((await api.getSpec(spec.id)).spec.status).toBe('awaiting_signature')

  // Soru: ilk kullanımda onay, sonra cevap ve sonraki satıra odak.
  await ceo.goto('/')
  const r1 = list.locator(`li[data-qid="${q1.id}"]`)
  const r2 = list.locator(`li[data-qid="${q2.id}"]`)
  await reveal(r1)
  // Önceki spec'lerden kalan kayıtlar r2'yi sonraki sayfaya itebilir; Tab'ın sonraki satırı olsun diye tüm kuyruğu aç.
  for (let i = 0; i < 50; i++) {
    const more = ceo.getByRole('button', { name: /Daha fazla göster/ })
    if ((await more.count()) === 0) break
    await more.click()
  }
  await expect(r2).toBeVisible()
  await r1.focus()
  await ceo.keyboard.press('Tab')
  const confirm = ceo.getByRole('dialog', { name: 'Tab ile cevap gönderilecek' })
  await expect(confirm).toBeVisible()
  await confirm.getByRole('button', { name: 'Cevapla' }).click()
  await expect.poll(async () => (await api.ok(api.call('GET', `/questions/${q1.id}`))).json.status).toBe('answered')
  await expect(r2).toBeFocused()
  expect((await api.ok(api.call('GET', `/questions/${q2.id}`))).json.status).toBe('open')
})

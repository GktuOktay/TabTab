import { test, expect } from '../support/fixtures.js'
import { projectCode } from '../support/seed.js'

// WP-10 (F-109): Tab Tab ile hızlı yakalama. Bir iş sayfasında metin seçilir, Ctrl+K açılıp metin yazılır, Tab Tab (çift Tab) hızlı yakalamayı açar;
// bağlam (rota, açık iş, seçili metin) sunucuya gider ve beklenen, açık işe bağlı doğar.
const PREF = 'tabtab-tab-kisayollari'

test('WP-10: iş sayfasında Tab Tab → hızlı yakalama → işe bağlı beklenen (bağlam sunucuda)', async ({ ceo, api }) => {
  test.setTimeout(120_000) // paket yükü altında sayfa yüklemeleri yavaşlar
  const code = projectCode('QC')
  const p = await api.project(code)
  const issue = (await api.ok(api.call('POST', '/issues', { body: { projectId: p.id, title: `Ödeme akışı ${code}`, body: 'Sağlayıcı olarak Iyzico kullanılacak.' } }))).json as { id: string; key: string }
  await ceo.evaluate((k) => localStorage.setItem(k, JSON.stringify({ enabled: true, tourSeen: true, skipConfirm: false })), PREF)

  await ceo.goto(`/isler/${issue.key}`)
  const heading = ceo.getByRole('heading', { level: 1, name: new RegExp(issue.key) })
  await expect(heading).toBeVisible()
  // Sayfadaki metni seç (komut paleti odağı alınca seçim kaybolur; son seçim saklanır).
  await heading.evaluate((el) => {
    const r = document.createRange()
    r.selectNodeContents(el)
    const s = window.getSelection()!
    s.removeAllRanges()
    s.addRange(r)
  })

  await ceo.keyboard.press('Control+k')
  const box = ceo.getByRole('combobox', { name: 'Komut ara' })
  await box.fill('Sandbox anahtarını bana bırakın')
  await box.press('Tab')
  await box.press('Tab')

  const dialog = ceo.getByRole('dialog', { name: 'Hızlı yakalama' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByLabel('Ne istiyorsunuz?')).toHaveValue('Sandbox anahtarını bana bırakın')
  const context = dialog.getByTestId('capture-context')
  await expect(context).toContainText(`/isler/${issue.key}`)
  await expect(context).toContainText(issue.key)
  await expect(context).toContainText('seçili metin')

  await dialog.getByLabel('Tür').selectOption('expectation')
  await dialog.getByRole('button', { name: /Tab Tab/ }).click()
  await expect(dialog).toBeHidden()

  // Sunucuda: beklenen açık işe bağlı; bağlam (rota, seçili metin) açıklamada.
  const list = (await api.ok(api.call('GET', `/expectations?project=${code}`))).json.items as Array<{ id: string; title: string; issueId: string | null; description?: string }>
  const ex = list.find((e) => e.title.startsWith('Sandbox anahtarını'))
  expect(ex, JSON.stringify(list)).toBeTruthy()
  expect(ex!.issueId).toBe(issue.id)
  expect(ex!.description).toContain(`Sayfa: /isler/${issue.key}`)
  expect(ex!.description).toContain(issue.key)

  // Beklenenler merkezinde görünür ve denetim zincirinde yakalama izi var.
  await ceo.goto('/?k=beklenen') // Pano kuyruğu, Beklenen süzgeci (kuyruk sayfalıdır: satır görünene dek "Daha fazla göster")
  const row = ceo.getByText('Sandbox anahtarını bana bırakın').first()
  for (let i = 0; i < 20 && (await row.count()) === 0; i++) {
    const more = ceo.getByRole('button', { name: /Daha fazla göster/ })
    if ((await more.count()) === 0) break
    await more.click()
  }
  await expect(row).toBeVisible()
  const audit = (await api.ok(api.call('GET', '/audit?limit=50'))).json as { items: Array<{ action: string }> }
  expect(audit.items.some((a) => a.action === 'createCapture')).toBe(true)
})

test('WP-10: aynı yakalama iş olarak açılır (todo) ve not türü işe yorum olur', async ({ ceo, api }) => {
  test.setTimeout(120_000)
  const code = projectCode('QD')
  const p = await api.project(code)
  const issue = (await api.ok(api.call('POST', '/issues', { body: { projectId: p.id, title: `Giriş ${code}` } }))).json as { id: string; key: string }
  await ceo.evaluate((k) => localStorage.setItem(k, JSON.stringify({ enabled: true, tourSeen: true, skipConfirm: false })), PREF)
  await ceo.goto(`/isler/${issue.key}`)
  await expect(ceo.getByRole('textbox', { name: 'Başlık' })).toHaveValue(`Giriş ${code}`)

  await ceo.keyboard.press('Control+k')
  const box = ceo.getByRole('combobox', { name: 'Komut ara' })
  await box.fill('Parola alanına göster düğmesi ekle')
  await box.press('Tab')
  await box.press('Tab')
  const dialog = ceo.getByRole('dialog', { name: 'Hızlı yakalama' })
  await dialog.getByRole('button', { name: /Tab Tab/ }).click()
  await expect(dialog).toBeHidden()
  const issues = (await api.ok(api.call('GET', `/issues?project=${code}&limit=50`))).json.items as Array<{ id: string; title: string; status: string; description: string }>
  const made = issues.find((i) => i.title === 'Parola alanına göster düğmesi ekle')
  expect(made, JSON.stringify(issues.map((i) => i.title))).toBeTruthy()
  expect(made!.status).toBe('todo')

  await ceo.keyboard.press('Control+k')
  const box2 = ceo.getByRole('combobox', { name: 'Komut ara' })
  await box2.fill('Kenar durumu da dene')
  await box2.press('Tab')
  await box2.press('Tab')
  const d2 = ceo.getByRole('dialog', { name: 'Hızlı yakalama' })
  await d2.getByLabel('Tür').selectOption('note')
  await d2.getByRole('button', { name: /Tab Tab/ }).click()
  await expect(d2).toBeHidden()
  const detail = (await api.ok(api.call('GET', `/issues/${issue.id}`))).json as { comments: Array<{ text: string }> }
  expect(detail.comments.some((c) => c.text.includes('Kenar durumu da dene'))).toBe(true)
})

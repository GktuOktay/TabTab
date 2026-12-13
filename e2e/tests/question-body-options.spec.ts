import type { Locator } from '@playwright/test'
import { test, expect } from '../support/fixtures.js'
import { callTool, idem, mcpClient } from '../support/mcp.js'
import { projectCode } from '../support/seed.js'

// spec-0019 CB-2..CB-5: şıksız (içe aktarım biçimli) soru; şıklar gövde tablosundan okunur. Metinler uydurmadır.
const BODY = ['Açılış ekranı hangi temayla gelsin?', '', '| Seçenek | Ne olur | Bedeli |', '|---|---|---|', '| **A (önerilen)** Açık tema | Gözü yormaz | |', '| B Koyu tema | | Gece rahat |'].join('\n')

type Item = { questionId: string; kind: string; answer?: { optionId: string | null }; untrusted: { custom?: string; comment: string } }

test('gövde şıkkı seçilir (custom=etiket), kendi cevabım yorum olur; şıksız metin custom olur; ajan ikisini görür', async ({ ceo, api, origin }) => {
  const code = projectCode('BO')
  const p = await api.project(code)
  const asker = await api.agent(`bo-asker-${code.toLowerCase()}-${Date.now() % 100000}`, ['read', 'write:questions'])
  const c = await mcpClient(origin, asker.token)
  try {
    const q1 = await callTool(c, 'ask_question', { projectId: p.id, title: `Tema seçimi ${code}`, body: BODY, idempotencyKey: idem() })
    const q2 = await callTool(c, 'ask_question', { projectId: p.id, title: `Tema notu ${code}`, body: 'Başka bir tema isteği var mı?', idempotencyKey: idem() })
    expect(q1.isError, q1.text).toBe(false)
    expect(q2.isError, q2.text).toBe(false)

    // Soru 1: gövde şıkkı + yorum. Şıklardan hiçbiri ön seçili gelmez.
    await ceo.goto(`/sorular/${q1.s.id}`)
    const radios = ceo.getByRole('group', { name: 'Seçenekler' }).getByRole('radio')
    await expect(ceo.getByText('Şıklar soru metninden okundu.')).toBeVisible()
    for (const r of await radios.all()) await expect(r).not.toBeChecked()
    // Hiçbiri seçili değilken hiçbir radyo seçili görünmez: boş radyonun zemini seçilininkinden farklı (jsdom :indeterminate stilini hesaplamaz).
    const bg = (loc: Locator) => loc.evaluate((el) => getComputedStyle(el).backgroundColor)
    const idle = await Promise.all((await radios.all()).map(bg))
    expect(new Set(idle).size).toBe(1)
    // Gövdedeki tablo ham "| a | b |" metni değil gerçek tablo.
    const table = ceo.getByRole('region', { name: 'Tablo' }).getByRole('table')
    await expect(table).toBeVisible()
    await expect(table.getByRole('columnheader', { name: 'Seçenek' })).toBeVisible()
    await expect(table.getByRole('cell', { name: 'Gözü yormaz' })).toBeVisible()
    await expect(ceo.getByText('| Seçenek |')).toHaveCount(0)
    await ceo.getByRole('radio', { name: /B · Koyu tema/ }).check()
    await expect.poll(() => bg(ceo.getByRole('radio', { name: /B · Koyu tema/ }))).not.toBe(idle[0])
    await expect.poll(() => bg(ceo.getByRole('radio', { name: /A · Açık tema/ }))).toBe(idle[0])
    await ceo.getByLabel('Kendi cevabım').fill('Gece için daha iyi')
    await ceo.getByRole('button', { name: 'Cevapla' }).click()
    await expect(ceo.getByText(/Cevap verildi, panel kilitli/)).toBeVisible({ timeout: 20_000 })
    await expect(ceo.getByRole('status').filter({ hasText: 'Cevaplandı' })).toContainText('B · Koyu tema')
    await expect(ceo.getByRole('status').filter({ hasText: 'Cevaplandı' })).toContainText('Yorum: Gece için daha iyi')

    // Soru 2: şık yok, yalnız metin; "?" yok.
    await ceo.goto(`/sorular/${q2.s.id}`)
    await ceo.getByLabel('Kendi cevabım').fill('Sistem temasını izlesin')
    await expect(ceo.getByText('Yazdığınız metin cevabınız olarak gider.')).toBeVisible()
    await ceo.getByRole('button', { name: 'Cevapla' }).click()
    await expect(ceo.getByText(/Cevap verildi, panel kilitli/)).toBeVisible({ timeout: 20_000 })
    const band = ceo.getByRole('status').filter({ hasText: 'Cevaplandı' })
    await expect(band).toContainText('Sistem temasını izlesin')
    expect(((await band.textContent()) ?? '').split('Sistem temasını izlesin')).toHaveLength(2) // metin bir kez

    const feed = await callTool(c, 'get_answers_since', { since: 0 })
    const items = feed.s.items as Item[]
    const a1 = items.find((i) => i.questionId === q1.s.id)!
    const a2 = items.find((i) => i.questionId === q2.s.id)!
    expect(a1.untrusted).toMatchObject({ custom: 'B · Koyu tema', comment: 'Gece için daha iyi' })
    expect(a2.untrusted).toMatchObject({ custom: 'Sistem temasını izlesin' })
    expect(a2.answer?.optionId ?? null).toBeNull()
  } finally {
    await c.close()
  }
})

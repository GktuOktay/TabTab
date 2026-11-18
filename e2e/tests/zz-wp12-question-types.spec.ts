import { test, expect, waitForBudget } from '../support/fixtures.js'
import { callTool, idem, mcpClient } from '../support/mcp.js'
import { projectCode } from '../support/seed.js'

// WP-12 (F-61..F-63, F-99): ajan 3 tipli sorudan oluşan bir soru turu gönderir (çoklu seçim, sıralama, sayı) -> CEO turu tek akışta yanıtlar:
// çoklu seçimde Tab hayaleti, sıralamada klavye, sayıda değer; yarım tur taslakla saklanır ve devam eder -> ajan tipli cevapları MCP'den okur
// -> ajan "cevabınla değiştirdim" yazar -> CEO sayfada görür. Dosya adı zz-: CEO bütçesi en sona.
test.describe.configure({ timeout: 180_000 })
const PREF = 'tabtab-tab-kisayollari'

test('WP-12: soru turu (çoklu seçim + sıralama + sayı) -> Tab hayaleti, klavye sıralama, taslak -> ajan tipli cevap okur -> cevabınla değiştirdim', async ({ ceo, api, origin }) => {
  await waitForBudget(520)
  const code = projectCode('QT')
  const p = await api.project(code)
  const asker = await api.agent(`qt-${code.toLowerCase()}-${Date.now() % 100000}`, ['read', 'write:questions', 'write:comments'])
  const c = await mcpClient(origin, asker.token)
  const roundId = `kurulum-${code.toLowerCase()}`
  try {
    const round = { roundId, roundTitle: `Kurulum turu ${code}` }
    const multi = await callTool(c, 'ask_question', { projectId: p.id, title: `Hangi kanallar? ${code}`, kind: 'multi', spec: { min: 1, max: 2 }, options: [{ label: 'E-posta' }, { label: 'SMS' }, { label: 'Push' }], recommended: { options: [0, 2] }, recommendation: 'E-posta ve Push yeterli', ...round, idempotencyKey: idem() })
    const rank = await callTool(c, 'ask_question', { projectId: p.id, title: `Öncelik sırası? ${code}`, kind: 'ranking', options: [{ label: 'Hız' }, { label: 'Güvenlik' }, { label: 'Maliyet' }], ...round, idempotencyKey: idem() })
    const num = await callTool(c, 'ask_question', { projectId: p.id, title: `Kaç gün? ${code}`, kind: 'number', spec: { min: 1, max: 30, unit: 'gün' }, ...round, idempotencyKey: idem() })
    for (const r of [multi, rank, num]) expect(r.isError, r.text).toBe(false)

    await ceo.evaluate((k) => localStorage.setItem(k, JSON.stringify({ enabled: true, tourSeen: true, skipConfirm: false })), PREF)
    await ceo.goto(`/sorular/tur/${roundId}`)
    await expect(ceo.getByRole('heading', { name: `Kurulum turu ${code}` })).toBeVisible()
    await expect(ceo.getByText('0/3')).toBeVisible()
    const sec = (key: string) => ceo.getByRole('region', { name: new RegExp(key) })
    const kMulti = multi.s.key as string
    const kRank = rank.s.key as string
    const kNum = num.s.key as string

    // Çoklu seçim: Tab hayaleti = önerilen şıklar + gerekçe; otomatik gönderilmez.
    const mbox = sec(kMulti).getByLabel('Yorum (isteğe bağlı)')
    await expect(mbox).toHaveAttribute('placeholder', 'E-posta ve Push yeterli')
    await mbox.focus()
    await ceo.keyboard.press('Tab')
    await expect(mbox).toHaveValue('E-posta ve Push yeterli')
    await expect(sec(kMulti).getByRole('checkbox', { name: /E-posta/ })).toBeChecked()
    await expect(sec(kMulti).getByRole('checkbox', { name: /Push/ })).toBeChecked()
    await expect(sec(kMulti).getByRole('checkbox', { name: /SMS/ })).toBeDisabled() // max 2
    expect((await api.ok(api.call('GET', `/questions/${multi.s.id}`))).json.status).toBe('open')

    // Sayı: sınır dışı değer gönderimi durdurur; geçerli değer hazır sayılır.
    const nbox = sec(kNum).getByLabel('Sayı')
    await nbox.fill('45')
    await ceo.getByRole('button', { name: /Hazır olanları gönder/ }).click()
    await expect(sec(kNum).getByRole('alert')).toContainText('En fazla 30 gün')
    await nbox.fill('14')

    // Yarım tur: taslak kaydet, sayfayı yenile, kaldığı yerden devam.
    await ceo.getByRole('button', { name: 'Taslağı kaydet' }).click()
    await expect(ceo.getByText(/taslağı kaydedildi/)).toBeVisible()
    await ceo.reload()
    await expect(sec(kMulti).getByRole('checkbox', { name: /E-posta/ })).toBeChecked()
    await expect(sec(kNum).getByLabel('Sayı')).toHaveValue('14')
    await expect(ceo.getByText('2 gönderime hazır')).toBeVisible()

    // Sıralama: klavye (Boşluk tut, ↓ taşı, Boşluk bırak): Güvenlik, Hız, Maliyet.
    const list = sec(kRank).getByRole('list', { name: 'Sıralama' })
    const first = list.getByRole('listitem').first()
    await expect(first).toHaveAttribute('aria-label', /1\. sıra: Hız/)
    await first.focus()
    await ceo.keyboard.press('Space')
    await expect(first).toHaveAttribute('aria-label', /tutuldu/)
    await ceo.keyboard.press('ArrowDown')
    await ceo.keyboard.press('Space')
    await expect(list.getByRole('listitem').nth(0)).toHaveAttribute('aria-label', /1\. sıra: Güvenlik/)
    await expect(list.getByRole('listitem').nth(1)).toHaveAttribute('aria-label', /2\. sıra: Hız/)
    await expect(ceo.getByText('3 gönderime hazır')).toBeVisible()

    await ceo.getByRole('button', { name: /Hazır olanları gönder \(3\)/ }).click()
    await expect(ceo.getByText('3/3')).toBeVisible({ timeout: 20_000 })
    await expect(ceo.getByText('3 cevap gönderildi.')).toBeVisible()

    // Ajan: tipli cevaplar makine okur biçimde.
    const ids = async (qid: string) => ((await api.ok(api.call('GET', `/questions/${qid}`))).json.options as Array<{ id: string }>).map((o) => o.id)
    const mIds = await ids(multi.s.id)
    const rIds = await ids(rank.s.id)
    const feed = await callTool(c, 'get_answers_since', { since: 0 })
    expect(feed.isError, feed.text).toBe(false)
    const by = new Map((feed.s.items as Array<{ questionId: string; kind: string; answer: { optionId: unknown; value: Record<string, unknown> }; untrusted: { comment: string } }>).map((i) => [i.questionId, i]))
    expect(by.get(multi.s.id)!.answer.value).toEqual({ kind: 'multi', optionIds: [mIds[0], mIds[2]] })
    expect(by.get(multi.s.id)!.untrusted.comment).toBe('E-posta ve Push yeterli')
    expect(by.get(rank.s.id)!.answer.value).toEqual({ kind: 'ranking', optionIds: [rIds[1], rIds[0], rIds[2]] })
    expect(by.get(num.s.id)!.answer.value).toEqual({ kind: 'number', value: 14 })
    expect([multi.s.id, rank.s.id, num.s.id].every((id) => by.get(id)!.kind === 'answer' && by.get(id)!.answer.optionId === null)).toBe(true)
    await callTool(c, 'ack_answers', { upTo: feed.s.cursor })

    // Ajan: cevaplanmamış soruya değil, cevaplanan soruya değişiklik bildirir; CEO sayfada görür.
    await ceo.goto(`/sorular/${num.s.id}`)
    await expect(ceo.getByText(/Cevap verildi, panel kilitli/)).toBeVisible()
    const rep = await callTool(c, 'report_change_from_answer', {
      id: num.s.id,
      summary: 'Süreyi 14 güne çektim',
      changes: [{ type: 'issue', ref: 'QT-I1', summary: 'Teslim süresi', before: '30 gün', after: '14 gün' }],
      idempotencyKey: idem(),
    })
    expect(rep.isError, rep.text).toBe(false)
    const box = ceo.getByRole('region', { name: 'Cevabınla değiştirdim' })
    await expect(box).toBeVisible({ timeout: 10_000 }) // yenilemesiz (canlı olay)
    await expect(box).toContainText('Süreyi 14 güne çektim')
    await expect(box).toContainText('30 gün')
    await expect(box).toContainText('14 gün')
    // Ajan cevabı değiştiremez/CEO eylemi araç listesinde yok.
    const names = (await c.listTools()).tools.map((t) => t.name)
    expect(names).toContain('report_change_from_answer')
    expect(names).not.toContain('answer_question')
  } finally {
    await c.close()
  }
})

test('WP-12: şık diyagram düğümüne bağlı -> "Diyagramda göster" tuvali o düğüme odaklı açar', async ({ ceo, api, origin }) => {
  await waitForBudget(120)
  const code = projectCode('QD')
  const p = await api.project(code)
  const g = (await api.ok(api.call('POST', '/diagrams', { body: { projectId: p.id, title: `Akış ${code}`, body: { nodes: [{ id: 'form', label: 'Giriş formu', kind: 'süreç', status: null, x: 0, y: 0 }, { id: 'karar', label: 'Doğrula', kind: 'karar', status: null, x: 220, y: 0 }], edges: [{ id: 'e1', source: 'form', target: 'karar' }], steps: [] } } }))).json
  const asker = await api.agent(`qd-${code.toLowerCase()}-${Date.now() % 100000}`, ['read', 'write:questions'])
  const c = await mcpClient(origin, asker.token)
  try {
    const q = await callTool(c, 'ask_question', { projectId: p.id, title: `Hangi adım yeniden yazılsın? ${code}`, options: [{ label: 'Doğrulama', pros: 'kritik', cons: 'zaman', diagram: { diagramId: g.id, nodeIds: ['karar'] } }, { label: 'Form' }], idempotencyKey: idem() })
    expect(q.isError, q.text).toBe(false)
    await ceo.goto(`/sorular/${q.s.id}`)
    await ceo.getByRole('link', { name: 'Doğrulama için diyagramda göster' }).first().click()
    await expect(ceo).toHaveURL(new RegExp(`/mimari\\?d=${g.id}&n=karar`))
    const items = ceo.getByRole('region', { name: 'Öğeler' })
    await expect(items).toBeVisible({ timeout: 20_000 })
    await expect(items.getByRole('checkbox', { name: 'Doğrula', exact: true })).toBeChecked()
    await expect(items.getByRole('checkbox', { name: 'Giriş formu', exact: true })).not.toBeChecked()
  } finally {
    await c.close()
  }
})

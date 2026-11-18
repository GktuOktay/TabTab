import { test, expect } from '../support/fixtures.js'
import { agentRest } from '../support/ceo-api.js'
import { projectCode } from '../support/seed.js'

// WP-13 (F-119, F-120, F-87): sunucu tarafı bildirim tercihleri, sessiz saat, proje susturma, bildirimden eylem.
const ask = (origin: string, token: string, projectId: string, title: string) =>
  agentRest(origin, token, 'POST', '/questions', { projectId, title, options: [{ label: 'Mavi', pros: 'a', cons: 'b' }, { label: 'Kırmızı', pros: 'c', cons: 'd' }] })

test('WP-13: bildirim panelinden şık seçmek soruyu cevaplar; onay bildiriminde yalnız "Onayı aç" vardır', async ({ ceo, api, origin }) => {
  const code = projectCode('NP')
  const p = await api.project(code)
  const agent = await api.agent(`np-ask-${code.toLowerCase()}-${Date.now() % 100000}`, ['read', 'write:questions', 'write:approvals'])
  const title = `Hangi renk ${code}?`
  const q = await ask(origin, agent.token, p.id, title)
  expect(q.status, JSON.stringify(q.json)).toBe(201)
  const appr = await agentRest(origin, agent.token, 'POST', '/approvals', { projectId: p.id, type: 'deploy', action: `Dağıtım ${code}`, impact: 'Etki yok', reversible: false, evidence: [] })
  expect(appr.status).toBe(201)

  await ceo.goto('/bildirimler')
  const row = ceo.getByRole('row').filter({ hasText: `Yeni soru: ${title}` })
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: `Yeni soru: ${title}: Kırmızı şıkkını seç` }).click()
  await expect.poll(async () => (await api.ok(api.call('GET', `/questions/${q.json.id}`))).json.status).toBe('answered')

  // Onay: bildirimde yalnız bağlantı; onay verilmez (ayrı ekran, passkey).
  const apprRow = ceo.getByRole('row').filter({ hasText: `Dağıtım ${code}` }).first()
  await expect(apprRow.getByRole('link', { name: 'Onayı aç' })).toBeVisible()
  await expect(apprRow.getByRole('button', { name: /^(Onayla|Reddet|Tamam)/ })).toHaveCount(0)
  expect((await api.ok(api.call('GET', `/approvals/${appr.json.id}`))).json.status).toBe('pending')
})

test('WP-13: sessiz saat rozeti korur; susturulan proje rozeti artırmaz; ayar arayüzden sunucuya yazılır', async ({ ceo, api, origin }) => {
  const code = projectCode('NQ')
  const p = await api.project(code)
  const agent = await api.agent(`np-quiet-${code.toLowerCase()}-${Date.now() % 100000}`, ['read', 'write:questions'])
  const unread = async () => (await api.ok(api.call('GET', '/counters'))).json.notifications as number
  const prefs = async () => (await api.ok(api.call('GET', '/notification-prefs'))).json
  const base = await prefs()
  expect(base.quiet.timezone).toBe('Europe/Istanbul')
  try {
    // Sessiz saat (tüm gün): rozet artar.
    await api.ok(api.call('PUT', '/notification-prefs', { body: { ...base, quiet: { enabled: true, start: '00:00', end: '23:59', timezone: 'UTC' } } }))
    const before = await unread()
    expect((await ask(origin, agent.token, p.id, `Sessiz ${code}`)).status).toBe(201)
    expect(await unread()).toBe(before + 1)

    // Proje susturma arayüzden: Ayarlar sekmesi, kutu işaretlenir, sunucu tercihi güncellenir.
    await ceo.goto('/bildirimler')
    await ceo.getByRole('tab', { name: 'Ayarlar' }).click()
    await ceo.getByLabel(`${p.title} projesini sustur`).check()
    await expect.poll(async () => (await prefs()).mutedProjects).toContain(p.id)
    const muted = await unread()
    expect((await ask(origin, agent.token, p.id, `Susturulmuş ${code}`)).status).toBe(201)
    expect(await unread()).toBe(muted) // rozet artmadı
    // Kayıt listede kalır.
    const items = (await api.ok(api.call('GET', '/notifications?limit=100'))).json.items as Array<{ title: string }>
    expect(items.some((n) => n.title.includes(`Susturulmuş ${code}`))).toBe(true)
  } finally {
    await api.ok(api.call('PUT', '/notification-prefs', { body: base }))
  }
})

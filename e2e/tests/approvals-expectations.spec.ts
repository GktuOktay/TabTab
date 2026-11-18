import { test, expect } from '../support/fixtures.js'
import { projectCode } from '../support/seed.js'

type Note = { id: string; title: string; meta: string; read: boolean }
const notes = async (api: { ok: (r: Promise<any>) => Promise<any>; call: (m: string, p: string) => Promise<any> }, key: string): Promise<Note[]> => // eslint-disable-line @typescript-eslint/no-explicit-any
  ((await api.ok(api.call('GET', '/notifications?limit=100'))).json.items as Note[]).filter((n) => `${n.title} ${n.meta}`.includes(key))

// KA-28 (onay kararı): zarf onayı CEO kararı arayüzden (passkey): onay ve gerekçeli ret; durum, denetim satırı ve bildirim REST'ten doğrulanır.
test('KA-28: onay kararı (onayla ve gerekçeli reddet) arayüzden, durum + denetim + bildirim', async ({ ceo, api }) => {
  const code = projectCode('AP')
  const p = await api.project(code)
  const mk = async (title: string) => (await api.ok(api.call('POST', '/approvals', { body: { projectId: p.id, type: 'deploy', action: title, impact: 'Etki yok', reversible: true, evidence: ['CI yeşil'] } }))).json
  const a1 = await mk(`Onaylanacak dağıtım ${code}`)
  const a2 = await mk(`Reddedilecek dağıtım ${code}`)
  for (const a of [a1, a2]) expect(a.status).toBe('pending')
  // Açılışta her onay için okunmamış bildirim var.
  for (const a of [a1, a2]) expect((await notes(api, a.key)).some((n) => !n.read)).toBe(true)

  await ceo.goto('/onaylar')
  // Onayla: passkey ister, kart "Onaylandı" olur.
  await ceo.getByRole('button', { name: `Onayla: ${a1.title}` }).click()
  await ceo.getByRole('radio', { name: 'Karara bağlanan' }).click()
  const decided = ceo.getByRole('list', { name: 'Onay istekleri' })
  await expect(decided.getByText(a1.title)).toBeVisible()
  await expect(decided.getByText('Onaylandı')).toBeVisible()
  expect((await api.ok(api.call('GET', `/approvals/${a1.id}`))).json.status).toBe('approved')

  // Reddet: gerekçe zorunlu (boş iken onay düğmesi pasif), sonra reddedilir.
  await ceo.getByRole('radio', { name: /^Bekleyen/ }).click()
  await ceo.getByRole('button', { name: `Reddet: ${a2.title}` }).click()
  const dialog = ceo.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: 'Reddet' })).toBeDisabled()
  await dialog.getByLabel('Not (gerekçe)').fill('Kapsam dışı, önce test.')
  await dialog.getByRole('button', { name: 'Reddet' }).click()
  await expect(dialog).toBeHidden()
  await ceo.getByRole('radio', { name: 'Karara bağlanan' }).click()
  await expect(decided.getByText('Reddedildi')).toBeVisible()
  await expect(decided.getByText(/Kapsam dışı, önce test\./)).toBeVisible()
  const rejected = (await api.ok(api.call('GET', `/approvals/${a2.id}`))).json
  expect(rejected.status).toBe('rejected')
  expect(rejected.decision.note).toBe('Kapsam dışı, önce test.')

  // REST: gerekçesiz ret reddedilir.
  const a3 = await mk(`Gerekçesiz ret ${code}`)
  const bad = await api.call('POST', `/approvals/${a3.id}/decide`, { match: (await api.ok(api.call('GET', `/approvals/${a3.id}`))).etag!, body: { decision: 'rejected' } })
  expect(bad.status).toBeGreaterThanOrEqual(400)
  expect((await api.ok(api.call('GET', `/approvals/${a3.id}`))).json.status).toBe('pending')

  // Denetim ve bildirim: iki karar kayıtlı, bildirimler okundu, zincir geçerli.
  for (const a of [a1, a2]) {
    const audit = await api.ok(api.call('GET', `/audit?action=decideApproval&record=${a.id}`))
    expect(audit.json.items.length, a.key).toBeGreaterThan(0)
    expect((await notes(api, a.key)).every((n) => n.read), a.key).toBe(true)
  }
  expect((await api.ok(api.call('GET', '/audit/verify'))).json).toMatchObject({ ok: true })
})

const getExp = async (api: any, projectId: string, id: string) => // eslint-disable-line @typescript-eslint/no-explicit-any
  ((await api.ok(api.call('GET', `/expectations?project=${projectId}`))).json.items as Array<{ id: string; status: string; note: string; doneAt: string | null }>).find((x) => x.id === id)!

// KA-28 (beklenen kapat, REST yolu): kapat + not, durum, denetim, bildirim okundu, ikinci kapatma reddi.
test('KA-28: beklenen kapat (REST): durum + not + denetim + bildirim', async ({ api }) => {
  const code = projectCode('EX')
  const p = await api.project(code)
  const made = await api.ok(api.call('POST', '/expectations', { body: { projectId: p.id, title: `REST beklenen ${code}`, description: 'CEO yapacak' } }))
  const e = made.json
  expect((await notes(api, e.key)).some((n) => !n.read)).toBe(true)
  const r = await api.call('POST', `/expectations/${e.id}:complete`, { match: made.etag!, body: { note: 'REST notu' } })
  expect(r.status, JSON.stringify(r.json)).toBe(200)
  const done = await getExp(api, p.id, e.id)
  expect([done.status, done.note]).toEqual(['done', 'REST notu'])
  expect((await api.ok(api.call('GET', `/audit?action=completeExpectation&record=${e.id}`))).json.items.length).toBeGreaterThan(0)
  expect((await notes(api, e.key)).every((n) => n.read)).toBe(true)
})

// KA-28 (beklenen kapat, arayüz): Pano kuyruğunda "Yaptım" + not.
// BİLİNEN HATA: http modunda web, ETag için `GET /expectations/:id` çağırır; sunucuda bu uç yok (404) → kapatma sessizce başarısız.
// Düzelince `test.fail` satırını kaldırın.
test('KA-28: beklenen kapat ("Yaptım" + not) arayüzden', async ({ ceo, api }) => {
  test.fail(true, 'GET /expectations/:id sunucuda yok (404): web ETag alamıyor')
  const code = projectCode('EY')
  const p = await api.project(code)
  const e = (await api.ok(api.call('POST', '/expectations', { body: { projectId: p.id, title: `Arayüz beklenen ${code}`, description: 'CEO yapacak' } }))).json
  await ceo.goto('/')
  await ceo.getByRole('button', { name: `${e.key} yaptım` }).click()
  const dialog = ceo.getByRole('dialog')
  await dialog.getByLabel('Not (isteğe bağlı)').fill('E2E: tamamlandı')
  await dialog.getByRole('button', { name: 'Yaptım' }).click()
  await expect(dialog).toBeHidden()
  await expect.poll(async () => (await getExp(api, p.id, e.id)).status, { timeout: 5000 }).toBe('done')
  expect((await getExp(api, p.id, e.id)).note).toBe('E2E: tamamlandı')
  expect((await api.ok(api.call('GET', `/audit?action=completeExpectation&record=${e.id}`))).json.items.length).toBeGreaterThan(0)
  expect((await notes(api, e.key)).every((n) => n.read)).toBe(true)
})

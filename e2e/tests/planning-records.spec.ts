import { test, expect } from '../support/fixtures.js'
import { agentRest } from '../support/ceo-api.js'
import { projectCode } from '../support/seed.js'

// WP-3: ister, risk, teslim, rapor sunucudan okunur (http modu); "yakında" ekranı yok; kural ihlalleri ve okundu işareti arayüzden.
test('WP-3: ister, risk ve teslim sunucudan listelenir; durum kuralı ve teslim akışı REST ile, görünüm arayüzde', async ({ ceo, api }) => {
  test.setTimeout(150_000)
  const code = projectCode('PL')
  const p = await api.project(code)
  const issue = (await api.ok(api.call('POST', '/issues', { body: { projectId: p.id, title: `Teslim işi ${code}` } }))).json
  const goal = (await api.ok(api.call('POST', '/goals', { body: { projectId: p.id, purpose: 'Amaç', objectives: ['Hedef A'] } }))).json
  const req = (await api.ok(api.call('POST', '/requirements', { body: { projectId: p.id, title: `İster ${code}`, acceptance: ['Ölçüt 1'], goalId: goal.id, objectiveId: 0 } }))).json
  const risk = (await api.ok(api.call('POST', '/risks', { body: { projectId: p.id, title: `Risk ${code}`, probability: 5, impact: 4, mitigation: 'Önlem' } }))).json
  const del = (await api.ok(api.call('POST', '/deliveries', { body: { projectId: p.id, title: `Teslim ${code}`, version: '1.0.0', ci: 'passed', issueIds: [issue.id] } }))).json
  expect([req.key, risk.key, del.key]).toEqual([`${code}-R1`, `${code}-RK1`, `${code}-TS1`])

  // Durum kuralı: planned -> delivered olmaz (409 wrong_stage).
  const direct = await api.call('PATCH', `/deliveries/${del.id}`, { match: (await api.ok(api.call('GET', `/deliveries/${del.id}`))).etag!, body: { status: 'delivered' } })
  expect(direct.status).toBe(409)

  await ceo.goto('/isterler')
  await expect(ceo.getByText(`İster ${code}`)).toBeVisible()
  await expect(ceo.getByText(/yakında/)).toHaveCount(0)
  await ceo.goto('/riskler')
  await expect(ceo.getByRole('cell', { name: `Risk ${code}` })).toBeVisible()
  await expect(ceo.getByText(/yakında/)).toHaveCount(0)
  await ceo.goto('/teslimler')
  await expect(ceo.getByText(`${del.key} · Teslim ${code}`)).toBeVisible()

  // Teslim akışı: incelemeye al, teslim et; bağlı ister de teslim edilmiş olur.
  let cur = await api.ok(api.call('GET', `/requirements/${req.id}`))
  cur = await api.ok(api.call('PATCH', `/requirements/${req.id}`, { match: cur.etag!, body: { status: 'planned', deliveryId: del.id } }))
  cur = await api.ok(api.call('PATCH', `/requirements/${req.id}`, { match: cur.etag!, body: { status: 'in_progress' } }))
  let d = await api.ok(api.call('GET', `/deliveries/${del.id}`))
  d = await api.ok(api.call('PATCH', `/deliveries/${del.id}`, { match: d.etag!, body: { status: 'in_review' } }))
  d = await api.ok(api.call('PATCH', `/deliveries/${del.id}`, { match: d.etag!, body: { status: 'delivered' } }))
  expect(d.json.status).toBe('delivered')
  expect((await api.ok(api.call('GET', `/requirements/${req.id}`))).json.status).toBe('delivered')
  await ceo.goto('/teslimler')
  await expect(ceo.getByText('Teslim edildi').first()).toBeVisible()
  const audit = await api.ok(api.call('GET', `/audit?action=updateDelivery&record=${del.id}`))
  expect(audit.json.items.length).toBeGreaterThan(0)
})

test('WP-3: rapor okundu işareti (ETag ile, idempotent) ve listede durum, ajan raporu internal açar', async ({ ceo, api, origin }) => {
  test.setTimeout(150_000)
  const code = projectCode('RP')
  const p = await api.project(code)
  const agent = await api.agent(`rep-${code.toLowerCase()}`, ['read', 'write:docs'])
  const made = await agentRest(origin, agent.token, 'POST', '/reports', { projectId: p.id, title: `Haftalık ${code}`, body: '# Özet\n\nDurum iyi.' })
  expect(made.status, JSON.stringify(made.json)).toBe(201)
  expect(made.json).toMatchObject({ status: 'unread', visibility: 'internal' })

  await ceo.goto('/raporlar')
  const row = ceo.getByRole('row', { name: new RegExp(`Haftalık ${code}`) })
  await expect(row).toBeVisible()
  await expect(row.getByText('Okunmadı', { exact: true }).last()).toBeVisible()
  // CEO okundu işaretler (ETag ile); liste yenilenince satır "Okundu" olur, ikinci işaret idempotent.
  const cur = await api.ok(api.call('GET', `/reports/${made.json.id}`))
  const read = await api.ok(api.call('POST', `/reports/${made.json.id}:mark-read`, { match: cur.etag!, body: {} }))
  expect(read.json.status).toBe('read')
  const again = await api.ok(api.call('POST', `/reports/${made.json.id}:mark-read`, { match: read.etag!, body: {} }))
  expect(again.etag).toBe(read.etag)
  await ceo.goto('/raporlar')
  await expect(ceo.getByRole('row', { name: new RegExp(`Haftalık ${code}`) }).getByText('Okundu', { exact: true })).toBeVisible()
})

import { agentRest } from '../support/ceo-api.js'
import { test, expect } from '../support/fixtures.js'
import { BODY_V1, projectCode } from '../support/seed.js'

// KA-35 (KR-1): kapı bağımsızlığı OS düzeyinde garanti değildir. Spec bir ajan token'ıyla, kapılar başka token'la yazılınca
// `gateIndependence:'same_os_user'`, aynı token iki kapıyı yazarsa `sharedTokenGates`; imza ekranı uyarır; denetimde `gateTokenWarning`.
test('KA-35: aynı OS kullanıcısı ve aynı token kapı uyarısı imza ekranında', async ({ ceo, api, origin }) => {
  const code = projectCode('GI')
  const sfx = `${code.toLowerCase()}${Date.now() % 100000}`
  const p = await api.project(code)
  const writer = await api.agent(`writer-${sfx}`, ['read', 'write:specs'])
  const both = await api.agent('agency-gate', ['read', 'gate:spec-critic', 'gate:appsec']) // tek token iki kapı
  const d = await api.decision(p.id)

  const created = await agentRest(origin, writer.token, 'POST', `/decisions/${d.id}:create-spec`, { lane: 2, title: 'Kapı bağımsızlığı', body: BODY_V1 })
  expect(created.status, JSON.stringify(created.json)).toBe(201)
  const spec = created.json
  expect((await api.getSpec(spec.id)).spec.gateIndependence).toBe('independent') // henüz kapı yok

  const submit = await agentRest(origin, writer.token, 'POST', `/specs/${spec.id}:submit`, undefined, { 'if-match': (await api.getSpec(spec.id)).etag })
  expect(submit.status, JSON.stringify(submit.json)).toBe(200)
  for (const gate of ['spec-critic', 'appsec']) {
    const r = await agentRest(origin, both.token, 'PUT', `/specs/${spec.id}/versions/1/gates/${gate}`, { status: 'passed', reportSha256: 'a'.repeat(64) })
    expect(r.status, JSON.stringify(r.json)).toBe(200)
  }

  const { spec: s } = await api.getSpec(spec.id)
  expect(s.status).toBe('awaiting_signature')
  expect(s.gateIndependence).toBe('same_token') // ortak token önceliklidir; farklı token + ajan yazarı için same_os_user (sunucu birim testi)
  expect(s.sharedTokenGates).toEqual(expect.arrayContaining(['spec-critic', 'appsec']))
  expect(Object.values(s.gateTokens)).toEqual([both.tokenId, both.tokenId])

  // agency-gate sonucu rapor özetiyle gelir; `gateTokenWarning` satırı yazılmaz.
  const audit = await api.call('GET', `/audit?action=gateTokenWarning&record=${spec.id}`)
  expect(audit.status).toBe(200)
  expect(audit.json.items).toHaveLength(0)

  // İmza ekranı: genel KR-1 uyarısı + "Aynı token" rozeti iki kapıda.
  await ceo.goto(`/specler/${spec.id}`)
  await ceo.getByRole('button', { name: 'İmzala' }).click()
  const dialog = ceo.getByRole('dialog')
  await expect(dialog.getByText(/Kapı ajanları aynı işletim sistemi kullanıcısında çalışır/)).toBeVisible()
  await expect(dialog.getByText('Aynı token (KR-1)')).toHaveCount(2)
  await expect(dialog.getByText(/agency-gate/).first()).toBeVisible() // kapıyı yazan ajan görünür
  await dialog.getByRole('button', { name: 'Vazgeç' }).click()

  // Kapı kapsamı agency-gate kimliğiyle verilir: yazar kimliği kendine kapı tokenı alamaz.
  await expect(api.agent(`solo-${sfx}`, ['read', 'write:specs', 'gate:spec-critic'])).rejects.toThrow(/422/)

  // Farklı token'lar: same_os_user (spec ajanla yazıldı, kapı başka token'la).
  const critic = await api.agent('agency-gate', ['read', 'gate:spec-critic'])
  const d3 = await api.decision(p.id, 'Üçüncü karar')
  const w3 = await agentRest(origin, writer.token, 'POST', `/decisions/${d3.id}:create-spec`, { lane: 2, title: 'Farklı token', body: BODY_V1 })
  expect(w3.status).toBe(201)
  await agentRest(origin, writer.token, 'POST', `/specs/${w3.json.id}:submit`, undefined, { 'if-match': (await api.getSpec(w3.json.id)).etag })
  expect((await agentRest(origin, critic.token, 'PUT', `/specs/${w3.json.id}/versions/1/gates/spec-critic`, { status: 'passed', reportSha256: 'a'.repeat(64) })).status).toBe(200)
  expect((await api.getSpec(w3.json.id)).spec.gateIndependence).toBe('same_os_user')
})

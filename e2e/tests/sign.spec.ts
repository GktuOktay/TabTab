import { test, expect } from '../support/fixtures.js'
import { BODY_V1, BODY_V2, gateAgents, passGates, projectCode } from '../support/seed.js'

// KA-6: imza ekranı düz metin + önceki imzalı sürümle fark gösterir; oturumla imza (ADR-0008); bağlı işler önceki durumlarına döner.
test('KA-6: imza modalı düz metin ve fark gösterir, oturumla imza işleri açar', async ({ ceo, api, origin }) => {
  const code = projectCode('SG')
  const p = await api.project(code)
  const g = await gateAgents(api, `ka6${Date.now() % 100000}`)
  const spec = await api.spec(p.id, 2, 'İmza senaryosu', BODY_V1)
  const issue = (await api.ok(api.call('POST', '/issues', { body: { projectId: p.id, title: 'Bağlı iş', specRef: spec.id, status: 'todo' } }))).json
  expect(issue.status).toBe('blocked')

  // v1: gönder, kapılar, imza (API); v2: revize → imza düşer, işler yeniden engellenir.
  await api.submit(spec.id)
  await passGates(origin, spec.id, 1, g.tokens)
  await api.sign(spec.id)
  expect((await api.ok(api.call('GET', `/issues/${issue.id}`))).json.status).toBe('todo')
  await api.revise(spec.id, BODY_V2, 'kapsam genişledi')
  await passGates(origin, spec.id, 2, g.tokens)
  expect((await api.ok(api.call('GET', `/issues/${issue.id}`))).json.status).toBe('blocked')
  expect((await api.getSpec(spec.id)).spec.status).toBe('awaiting_signature')

  await ceo.goto(`/specler/${spec.id}`)
  await ceo.getByRole('button', { name: 'İmzala' }).click()
  const dialog = ceo.getByRole('dialog')
  // Düz metin: sunucunun hash'lediği baytlar.
  const plain = dialog.getByLabel('Düz metin (imzalanan baytlar)')
  await expect(plain).toContainText('3. Üçüncü madde eklendi')
  expect(await plain.textContent()).toBe(BODY_V2)
  // Fark: v1 imzası düştü, eklenen/değişen satırlar görünür (imza düğmesinden önce).
  const diff = dialog.getByRole('region', { name: 'Önceki imzalı sürümle satır farkı' })
  await expect(diff).toContainText('3. Üçüncü madde eklendi')
  await expect(dialog.getByText(/v\S+ imzası düştü; 3 satır farklı\./)).toBeVisible()
  expect(await dialog.getByRole('heading', { name: 'Önceki imzalı sürümle fark' }).boundingBox().then((b) => b!.y)).toBeLessThan(await dialog.getByRole('button', { name: 'İmzala', exact: true }).boundingBox().then((b) => b!.y))

  // Oturumla imza (passkey yok): onay penceresi tam metni gösterir, "İmzala" ile atılır.
  await dialog.getByRole('button', { name: 'İmzala', exact: true }).click()
  await expect(dialog.getByText(/İmza v\S+ sürümüne bağlandı ve spec kilitlendi\./)).toBeVisible()
  await expect(dialog.getByText('1 bağlı görev Yapılacak durumuna geçti.')).toBeVisible()

  const after = await api.getSpec(spec.id)
  expect(after.spec.status).toBe('signed')
  expect(after.spec.signature.versionN ?? after.spec.signature.version).toBe(2)
  expect(after.spec.signature.method).toBe('session')
  expect(after.spec.signature.signatureValid).toBe(true)
  expect((await api.ok(api.call('GET', `/issues/${issue.id}`))).json.status).toBe('todo')
  expect((await api.ok(api.call('GET', '/audit/verify'))).json).toMatchObject({ ok: true })
})

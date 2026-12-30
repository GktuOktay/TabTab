import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, waitForBudget } from '../support/fixtures.js'
import { BODY_V1, gateAgents, passGates, projectCode } from '../support/seed.js'

// spec-0046: CEO imza kaynağını iki yönde onay penceresiyle değiştirir; git kipinde İmzala düğmesinin yerini not alır; müşteri görünümünde kartlar yoktur.
test('imza kaynağı: iki yönde geçiş, git kipinde İmzala yok, müşteri görünümünde kart yok', async ({ ceo, api, origin }) => {
  await waitForBudget(60)
  const code = projectCode('SS')
  const p = await api.project(code)
  const repo = join(process.env.E2E_DIR!, 'repos', code.toLowerCase())
  mkdirSync(repo, { recursive: true })
  execFileSync('git', ['init', '-q'], { cwd: repo })
  await api.ok(api.call('PUT', `/projects/${p.id}/git`, { body: { repoPath: repo, mode: 'webhook' } }))
  const source = async () => (await api.ok(api.call('GET', `/projects/${p.id}/signature-source`))).json.source as string

  const gitTab = `/projeler/${p.id}?t=git`
  const sourceCard = ceo.getByRole('region', { name: 'Spec imza kaynağı' })
  const flip = async (button: string) => {
    await ceo.goto(gitTab)
    await sourceCard.getByRole('button', { name: button }).click()
    await ceo.getByRole('dialog').getByRole('button', { name: button }).click()
    await expect(ceo.getByRole('dialog')).toBeHidden()
  }

  await flip('Git imzasına geç')
  await expect(sourceCard.getByText('Kaynak: Git')).toBeVisible()
  expect(await source()).toBe('git')

  // git kipinde: imzaya sunmak onay kartı açmaz, İmzala düğmesinin yerinde not durur.
  const g = await gateAgents(api)
  const spec = await api.spec(p.id, 2, `İmza kaynağı ${code}`, BODY_V1)
  await api.submit(spec.id)
  await passGates(origin, spec.id, 1, g.tokens)
  const specCard = ceo.getByRole('region', { name: 'Git imzası' })
  await ceo.goto(`/specler/${spec.id}`)
  await expect(ceo.getByText("Bu projede imza git'te atılır.")).toBeVisible()
  await expect(ceo.getByRole('button', { name: 'İmzala', exact: true })).toHaveCount(0)
  await expect(specCard).toBeVisible()

  await flip('TabTab imzasına dön')
  await expect(sourceCard.getByText('Kaynak: TabTab')).toBeVisible()
  expect(await source()).toBe('tabtab')
  await ceo.goto(`/specler/${spec.id}`)
  await expect(ceo.getByRole('button', { name: 'İmzala', exact: true })).toBeVisible()

  // Müşteri görünümü: proje ve spec görünür olsa da iki kart yok. Oturum ortaktır: sonunda kapatılır.
  await api.setVisibility('projects', p.id, 'customer')
  await api.setVisibility('specs', spec.id, 'customer')
  try {
    await api.ok(api.call('PUT', '/me/customer-view', { body: { on: true } }))
    for (const [path, card] of [[gitTab, sourceCard], [`/specler/${spec.id}`, specCard]] as const) {
      await ceo.goto(path)
      await ceo.waitForLoadState('networkidle')
      await expect(ceo.getByRole('main')).toBeVisible()
      await expect(card).toHaveCount(0)
    }
  } finally {
    await api.ok(api.call('PUT', '/me/customer-view', { body: { on: false } }))
    // Açılan imza kartı ortak kuyrukta kalmasın.
    await api.sign(spec.id)
  }
})

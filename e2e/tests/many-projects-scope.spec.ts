import { test, expect, settleBudget, waitForBudget } from '../support/fixtures.js'
import { projectCode } from '../support/seed.js'

// CB-12: 25 proje `?p=` ile seçilince soru listesi, belgeler sayfası ve pano hatasız açılır; konsolda ve ağda 4xx yok.
test.describe.configure({ timeout: 240_000 })

test('CB-12: 25 projeli kapsam: sorular, belgeler ve pano hatasız açılır', async ({ ceo, api }) => {
  const ids: string[] = []
  for (let i = 0; i < 30; i++) {
    if (i % 10 === 0) await waitForBudget(60)
    ids.push((await api.project(projectCode('MP'))).id)
  }
  const sel = ids.slice(0, 25)
  await api.ok(api.call('POST', '/questions', { body: { projectId: sel[0], title: `Cok proje sorusu ${sel[0]}`, options: [{ label: 'A', pros: 'x', cons: 'y' }, { label: 'B', pros: 'x', cons: 'y' }] } }))

  const problems: string[] = []
  const reqs: string[] = []
  ceo.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console: ${m.text()}`)
  })
  ceo.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))
  ceo.on('response', (r) => {
    if (r.url().includes('/api/') && r.status() >= 400) problems.push(`http ${r.status()}: ${r.url().slice(0, 140)}`)
  })
  ceo.on('request', (r) => {
    const u = r.url()
    if (u.includes('/api/') && u.includes('project=')) reqs.push(u)
  })

  for (const path of ['/sorular', '/belgeler', '/']) {
    await waitForBudget(40)
    await ceo.goto(`${path}${path.includes('?') ? '&' : '?'}p=${sel.join(',')}`)
    await settleBudget(ceo, path)
    await expect(ceo.getByRole('button', { name: 'Hesap' }), path).toBeVisible()
    await ceo.waitForLoadState('networkidle')
    await expect(ceo.getByText('Sayfa bulunamadı'), `${path}: 404`).toHaveCount(0)
  }
  // Web, seçili 25 kimliğin hepsini süzgece taşıyor mu (kırpma yok)?
  const full = reqs.filter((u) => sel.every((id) => decodeURIComponent(u).includes(id)))
  expect(full.length, `25 kimliğin tamamını taşıyan istek (görülen project= istekleri: ${reqs.length})`).toBeGreaterThan(0)
  expect(problems).toEqual([])
})

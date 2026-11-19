import { deflateRawSync } from 'node:zlib'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { test, expect, waitForBudget } from '../support/fixtures.js'
import { projectCode } from '../support/seed.js'

// WP-19: karar zaman çizelgesi (F-74), ajan karnesi (F-106), sözlük (F-85), diyagram şablon/dışa aktarma (F-56, F-58), draw.io (F-59).
// Her özellik için kısa bir uçtan uca akış. Dosya adı zz-: CEO bütçesi en sona.
test.describe.configure({ timeout: 150_000 })

test('F-74 + F-106: karar zaman çizelgesi ve ajan karnesi açılır', async ({ ceo, api }) => {
  await waitForBudget(300)
  const code = projectCode('TL')
  const p = await api.project(code)
  const d = await api.decision(p.id, `Zaman çizelgesi kararı ${code}`)
  await api.agent(`karne-${code.toLowerCase()}`, ['read'], [p.id])

  await ceo.goto(`/kararlar/zaman?p=${p.id}`)
  const row = ceo.getByRole('listitem', { name: new RegExp(`${d.key}: Zaman çizelgesi kararı`) })
  await expect(row).toBeVisible()
  await expect(row.getByText('Kabul edildi')).toBeVisible()
  await expect(row.getByRole('link', { name: /-S\d+$/ })).toBeVisible() // kaynak soru
  await ceo.getByLabel('Başlangıç tarihi').fill('2999-01-01')
  await expect(ceo.getByText('Bu aralıkta karar yok')).toBeVisible()

  await ceo.goto('/ajanlar/karne')
  await expect(ceo.getByRole('listitem', { name: `karne-${code.toLowerCase()} karnesi` })).toBeVisible()
  await expect(ceo.getByRole('heading', { name: 'Ajan karnesi' })).toBeVisible()
})

test('F-85: sözlük terimi eklenir, belgede ipucuyla vurgulanır', async ({ ceo, api }) => {
  await waitForBudget(300)
  const code = projectCode('GL')
  const p = await api.project(code)
  const doc = (await api.ok(api.call('POST', '/documents', { body: { projectId: p.id, title: `Sözlük belgesi ${code}`, body: 'Pano ekranı sizi bekleyenleri gösterir.' } }))).json

  await ceo.goto(`/sozluk?p=${p.id}`)
  await ceo.getByLabel('Terim', { exact: true }).fill('Pano')
  await ceo.getByLabel('Tanım').fill('Sizi bekleyenlerin özeti')
  await ceo.getByRole('button', { name: 'Terim ekle' }).click()
  await expect(ceo.getByRole('listitem', { name: 'Pano' })).toBeVisible()

  await ceo.goto(`/belgeler/${doc.id}`)
  const mark = ceo.getByTestId('doc-body').locator('abbr.gl-term')
  await expect(mark).toHaveCount(1)
  await expect(mark).toHaveAttribute('title', 'Pano: Sizi bekleyenlerin özeti')
})

test('F-56 + F-58 + F-59: C4 şablonundan diyagram, SVG/JSON dışa aktarma, draw.io içe aktarma', async ({ ceo, api }) => {
  await waitForBudget(300)
  const code = projectCode('DG')
  const p = await api.project(code)

  // Şablon (C4 kapsayıcı) -> diyagram; tuvalda dışa aktarma.
  const g = (await api.ok(api.call('POST', '/diagrams:from-template', { body: { projectId: p.id, templateId: 'c4-kapsayici' } }))).json
  await ceo.goto(`/mimari?d=${g.id}`)
  await expect(ceo.getByRole('toolbar', { name: 'Tuval araçları' })).toBeVisible()
  const [svg] = await Promise.all([ceo.waitForEvent('download'), ceo.getByRole('button', { name: 'SVG dışa aktar' }).click()])
  expect(svg.suggestedFilename()).toMatch(/\.svg$/)
  const [json] = await Promise.all([ceo.waitForEvent('download'), ceo.getByRole('button', { name: 'JSON dışa aktar' }).click()])
  expect(json.suggestedFilename()).toMatch(/\.json$/)

  // draw.io: sıkıştırılmış (deflate+base64) dosya arayüzden yüklenir.
  const model = '<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="a" value="Başla" vertex="1" parent="1"><mxGeometry x="0" y="0" width="120" height="40" as="geometry"/></mxCell><mxCell id="b" value="Bitir" vertex="1" parent="1"><mxGeometry x="200" y="0" width="120" height="40" as="geometry"/></mxCell><mxCell id="e" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" as="geometry"/></mxCell></root></mxGraphModel>'
  const file = join(tmpdir(), `wp19-${code}.drawio`)
  writeFileSync(file, `<mxfile><diagram name="S">${deflateRawSync(Buffer.from(encodeURIComponent(model))).toString('base64')}</diagram></mxfile>`)
  await ceo.goto('/mimari')
  await ceo.getByRole('button', { name: /Yeni topoloji/ }).click()
  const form = ceo.getByRole('region', { name: 'Yeni topoloji' })
  await form.getByLabel('Proje', { exact: true }).selectOption(p.id)
  await form.getByLabel('draw.io dosyası').setInputFiles(file)
  await expect(ceo.getByRole('group', { name: /: 2 düğüm, 1 kenar/ })).toBeVisible()

  // Reddedilen dosya: DTD.
  const bad = await api.call('POST', '/diagrams:from-drawio', { body: { projectId: p.id, xml: '<!DOCTYPE a [<!ENTITY x "y">]><a/>' } })
  expect(bad.status).toBe(422)
})

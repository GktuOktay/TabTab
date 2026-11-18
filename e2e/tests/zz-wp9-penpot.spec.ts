import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test, expect, waitForBudget } from '../support/fixtures.js'
import { projectCode } from '../support/seed.js'

// WP-9 (F-8, F-36, F-57, F-60, F-67, F-81): Penpot adresi iş kaydına yapıştırılır; sunucu yapılandırılmış (SAHTE) Penpot'tan
// ad ve küçük resmi alır; kart önizlemesi TabTab origin'inden görünür. Gerçek Penpot'a gidilmez.
test.describe.configure({ timeout: 120_000 })

const FILE = '11111111-1111-4111-8111-111111111111'
const PAGE = '22222222-2222-4222-8222-222222222222'
const BOARD = '33333333-3333-4333-8333-333333333333'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==', 'base64')

function startFakePenpot(): Promise<{ server: Server; base: string; hits: string[] }> {
  const hits: string[] = []
  const server = createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`)
    res.setHeader('content-type', 'application/json')
    if (req.url === '/api/rpc/command/get-file') return void res.end(JSON.stringify({ name: 'Müşteri akışı', data: { pages: [PAGE], pagesIndex: { [PAGE]: { name: 'Sayfa 1', objects: { [BOARD]: { name: 'Giriş ekranı' } } } } } }))
    if (req.url === '/api/rpc/command/get-file-object-thumbnails') return void res.end(JSON.stringify({ [`${PAGE}/${BOARD}`]: `data:image/png;base64,${PNG.toString('base64')}` }))
    res.statusCode = 404
    res.end('{}')
  })
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, hits })))
}

test('WP-9: Penpot adresini işe yapıştır → önizleme kartı (ad + küçük resim) → yeniden yüklemede kalır; yabancı ana makine reddedilir', async ({ ceo, api }) => {
  await waitForBudget(450)
  const fake = await startFakePenpot()
  try {
    // Kurulum sihirbazının kaydettiği Penpot adresi yeniden kullanılır.
    await api.ok(api.call('PUT', '/setup/steps/penpot/data', { body: { data: { penpotUrl: fake.base } } }))
    const code = projectCode('PP')
    const p = await api.project(code)
    const issue = (await api.ok(api.call('POST', '/issues', { body: { projectId: p.id, title: `Giriş ekranı ${code}` } }))).json

    const toPenpot: string[] = []
    ceo.on('request', (r) => {
      if (r.url().startsWith(fake.base)) toPenpot.push(r.url())
    })
    await ceo.goto(`/isler/${issue.id}`)
    const section = ceo.getByRole('region', { name: 'Penpot tasarımları' })

    // Yabancı ana makine: sunucu reddeder, hata görünür, kart yok.
    await section.getByLabel('Penpot adresi').fill(`http://evil.example/#/workspace?file-id=${FILE}`)
    await section.getByRole('button', { name: 'Bağla' }).click()
    await expect(section.getByRole('alert')).toContainText('kurulumdaki Penpot')
    await expect(section.getByRole('listitem')).toHaveCount(0)

    // Geçerli adres: kart ve küçük resim.
    const url = `${fake.base}/#/workspace?team-id=44444444-4444-4444-8444-444444444444&file-id=${FILE}&page-id=${PAGE}&board-id=${BOARD}`
    await section.getByLabel('Penpot adresi').fill(url)
    await section.getByRole('button', { name: 'Bağla' }).click()
    const card = section.getByRole('listitem', { name: 'Penpot: Giriş ekranı' })
    await expect(card).toBeVisible()
    await expect(card.getByText('Müşteri akışı · Sayfa 1')).toBeVisible()
    const img = card.getByRole('img', { name: 'Giriş ekranı önizlemesi' })
    await expect(img).toBeVisible()
    await expect.poll(() => img.evaluate((e: HTMLImageElement) => e.complete && e.naturalWidth > 0)).toBe(true)
    expect(await img.getAttribute('src')).toMatch(/^\/api\/v1\/penpot\/links\/[0-9A-Z]{26}\/thumbnail$/)
    await expect(card.getByRole('link', { name: /Tasarımda göster/ })).toHaveAttribute('href', new RegExp(`^${fake.base}/#/workspace\\?`))

    // Önizleme tarayıcıdan değil sunucudan alındı; sunucu Penpot'a gitti.
    expect(toPenpot).toEqual([])
    expect(fake.hits.some((h) => h.includes('get-file'))).toBe(true)

    // Yeniden yüklemede kalır (sunucuda kayıtlı).
    await ceo.reload()
    await expect(ceo.getByRole('region', { name: 'Penpot tasarımları' }).getByRole('listitem', { name: 'Penpot: Giriş ekranı' })).toBeVisible()
    const list = (await api.ok(api.call('GET', `/penpot/links?recordType=issue&recordId=${issue.id}`))).json.items as Array<{ meta: { fileName: string } }>
    expect(list).toHaveLength(1)
    expect(list[0]!.meta.fileName).toBe('Müşteri akışı')
  } finally {
    await new Promise((r) => fake.server.close(r))
  }
})

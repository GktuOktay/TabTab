import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect } from '../support/fixtures.js'
import { projectCode } from '../support/seed.js'

// Sayfa başına /api isteği ölçümü (http modu). İki ölçü: "ilk yükleme" (tam sayfa yüklemesi: kabuk + sayfa sorguları) ve
// "SPA geçişi" (kabuk önbellekte; yalnız sayfanın kendi sorguları). Tablo e2e/reports/api-calls.md'ye yazılır.
// Bütçe: her sorgu bir kez gider (`issueMeta` proje listesini `projects` sorgusundan alır). İş sayfalarında proje başına 4 istek
// (states/labels/cycles/modules) eklenir; tam takımda 3 proje görünür. Ölçüm: tam takımda SPA en çok 13, ilk yükleme en çok 23
// (tek başına 5 / 15). B2: her tam yükleme +1 `GET /events` (SSE bağlantısı; yoklama yok). Bütçe: SPA geçişi ≤ 16, ilk yükleme ≤ 36 (WP-3: planlama kayıtları artık sunucudan; Pano ve Proje faz, iş paketi, amaç, ister, risk, teslim, rapor listelerini de çeker: +7). Aşan sayfa test hatası verir; sorgu listesi rapora girer.
// WP-18 sonrası (tam takım, 3 proje): liste sayfaları sunucu sayfası kullanır (süzgeç/sıralama/toplam sunucuda; Pano özeti tek istek).
// Eski ölçüm: SPA ≤ 16 (İş detayı 16), ilk yükleme ≤ 24..36; Bildirimler ilk yükleme 16 (tüm soru/onay/beklenen/iş çekiliyordu).
// Yeni: sunucu sayfası kullanan "salt liste" sayfaları (Pano, Sorular, Kararlar, Specler, Onaylar, Bildirimler) SPA ≤ 2, ilk yükleme ≤ 11 istek.
// İşler ve iş ekranları proje başına 4 üst veri isteği (durum, etiket, cycle, modül) yüzünden 3 projede 12 istek taşır: onlar için genel bütçe.
// Toplu veri gereken özet sayfaları (Plan, Döngü, Modül, Projeler, Proje, Soru detayı bağ çözümü) hâlâ tüm kayıtları çeker; limit=200 denetimi
// yalnız liste sayfalarına ve İşler'e uygulanır.
const BUDGET_SPA = 17
const BUDGET_FIRST = 29
const LIST_PAGES = new Set(['Pano', 'Sorular', 'Kararlar', 'Specler', 'Onaylar', 'Bildirimler'])
const LIST_BUDGET_SPA = 2
const LIST_BUDGET_FIRST = 11 // +1: GET /views (kayıtlı görünümler menüsü) Sorular/Kararlar listelerinde
const NO_FETCH_ALL = new Set([...LIST_PAGES, 'İşler'])

const norm = (url: string) => new URL(url).pathname.replace('/api/v1', '').replace(/\b[0-9A-HJKMNP-TV-Z]{26}\b/g, ':id') + (new URL(url).search ? '?…' : '')

test('API istek bütçesi: ana rotalar', async ({ ceo, api }) => {
  test.setTimeout(240_000)
  const code = projectCode('BG')
  const p = await api.project(code)
  const issue = (await api.ok(api.call('POST', '/issues', { body: { projectId: p.id, title: `Bütçe işi ${code}` } }))).json
  const q = (await api.ok(api.call('POST', '/questions', { body: { projectId: p.id, title: `Bütçe sorusu ${code}`, options: [{ label: 'A', pros: 'x', cons: 'y' }, { label: 'B', pros: 'x', cons: 'y' }] } }))).json

  const routes: Array<[string, string]> = [
    ['Pano', '/'], ['İşler', '/isler'], ['İş detayı', `/isler/${issue.id}`], ['Döngüler', '/isler/cycle'], ['Modüller', '/isler/moduller'],
    ['Plan', '/plan'], ['Sorular', '/sorular'], ['Soru detayı', `/sorular/${q.id}`], ['Kararlar', '/kararlar'],
    ['Specler', '/specler'], ['Onaylar', '/onaylar'], ['Bildirimler', '/bildirimler'],
    ['Projeler', '/projeler'], ['Proje', `/projeler/${p.id}`], ['Ayarlar', '/ayarlar'], ['Ayarlar/Denetim', '/ayarlar?t=denetim'],
  ]

  let bucket: string[] = []
  // WP-18: liste sayfalarında hiçbir kayıt listesi limit=200 imleç döngüsüyle toplanmaz (sunucu sayfası).
  const fetchAllLists: string[] = []
  let current = ''
  ceo.on('request', (r) => {
    if (!r.url().includes('/api/v1/')) return
    bucket.push(`${r.method()} ${norm(r.url())}`)
    const u = new URL(r.url())
    if (NO_FETCH_ALL.has(current) && /\/(issues|questions|decisions|specs|approvals|expectations)$/.test(u.pathname) && u.searchParams.get('limit') === '200') fetchAllLists.push(`${current}: ${u.pathname}${u.search}`)
  })
  const settle = async () => {
    await ceo.waitForLoadState('networkidle')
    await ceo.waitForTimeout(500)
  }
  const rows: Array<{ name: string; path: string; first: string[]; spa: string[] }> = []
  for (const [name, path] of routes) {
    current = name
    bucket = []
    await ceo.goto(path)
    await settle()
    const first = bucket
    bucket = [] // ayrı dizi: sonraki gezinti `first`e sızmasın (önceden her istek ×2 görünüyordu: ölçüm hatası)
    // SPA geçişi: önce başka bir sayfaya git (Pano), sonra istemci yönlendirmesiyle hedefe geç.
    current = ''
    await ceo.goto('/bildirimler')
    await settle()
    current = name
    bucket = []
    await ceo.evaluate((to) => {
      window.history.pushState({}, '', to)
      window.dispatchEvent(new PopStateEvent('popstate'))
    }, path)
    await settle()
    rows.push({ name, path, first, spa: bucket })
  }

  const group = (xs: string[]) => {
    const m = new Map<string, number>()
    for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1)
    return [...m].map(([k, v]) => (v > 1 ? `${k} ×${v}` : k)).join('<br>')
  }
  const md = [
    '# API istek ölçümü (http modu)',
    '',
    `Üretildi: \`e2e/tests/api-budget.spec.ts\`. Bütçe: SPA geçişi ≤ ${BUDGET_SPA}, ilk yükleme ≤ ${BUDGET_FIRST} istek/sayfa (liste sayfaları: ≤ ${LIST_BUDGET_SPA} / ≤ ${LIST_BUDGET_FIRST}). "SPA geçişi" = kabuk yüklü, istemci yönlendirmesiyle sayfaya geçiş (sayfanın kendi sorguları).`,
    '',
    '| Sayfa | Yol | İlk yükleme | SPA geçişi | SPA geçişi istekleri |',
    '|---|---|---:|---:|---|',
    ...rows.map((r) => `| ${r.name} | \`${r.path.replace(/[0-9A-HJKMNP-TV-Z]{26}/, ':id')}\` | ${r.first.length} | ${r.spa.length} | ${group(r.spa)} |`),
    '',
    '## İlk yükleme istekleri',
    '',
    ...rows.map((r) => `- **${r.name}** (${r.first.length}): ${group(r.first).replace(/<br>/g, '; ')}`),
    '',
  ].join('\n')
  mkdirSync(join(import.meta.dirname, '..', 'reports'), { recursive: true })
  writeFileSync(join(import.meta.dirname, '..', 'reports', 'api-calls.md'), md)

  const overSpa = rows.filter((r) => r.spa.length > (LIST_PAGES.has(r.name) ? LIST_BUDGET_SPA : BUDGET_SPA)).map((r) => `${r.name}: ${r.spa.length}`)
  const overFirst = rows.filter((r) => r.first.length > (LIST_PAGES.has(r.name) ? LIST_BUDGET_FIRST : BUDGET_FIRST)).map((r) => `${r.name}: ${r.first.length}`)
  expect(overSpa, 'SPA geçişi bütçesi aşıldı').toEqual([])
  expect(overFirst, 'ilk yükleme bütçesi aşıldı').toEqual([])
  expect(fetchAllLists, 'liste sayfaları tüm kayıtları limit=200 ile çekmemeli (WP-18)').toEqual([])
})

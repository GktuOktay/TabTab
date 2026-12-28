import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Principal } from '@tabtab/domain'
import { SearchResponse } from '@tabtab/api-contract'
import { SEARCH_CANDIDATE_CAP, SEARCH_TYPES, SearchService, type SearchInput } from '../../src/search/service.js'
import { WorkRepo } from '../../src/work/repo.js'
import { asSystem } from '../helpers.js'
import { b3Env, type B3Env } from '../b3/env.js'
import { ReferenceSearch } from './search-cap-reference.js'
import { asyncOf } from '../../src/db/async.js'

// spec-0018 K-5 / AC-13: tür başına en yeni N eşleşme aday olur, yalnız onlar sıralanır, sayı N'de durur, `capped` döner.
// Eşleşme sınırın altındaysa sonuç eski uygulamayla (ReferenceSearch) birebir aynıdır. Küçük sınırla (kurucu parametresi)
// üç yürütme yolu da (az eşleşme, tarih penceresi, pencereye sığmayan seyrek tür) küçük veriyle sınanır.

const CAP = 20
const CEO: Principal = { kind: 'ceo' }
const CUSTOMER: Principal = { kind: 'ceo', customerView: true }
const agent = (projects: string[] | '*', agentId = 'alfa'): Principal => ({ kind: 'agent', agentId, tokenId: 't', scopes: ['read'], projects })

let w: B3Env
let repo: WorkRepo
const pid: Record<string, string> = {}
let seq = 0

/** Belirlenimli sözde rastgele. */
let s = 7
const rnd = (): number => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296
const id = (): string => `01ZZ${String(++seq).padStart(22, '0')}`
const DAY = 86_400_000
const at = (ms: number): string => new Date(Date.UTC(2026, 0, 1) + ms).toISOString()

function insert(table: string, vals: Record<string, unknown>): string {
  const cols = w.env.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string; type: string; notnull: number; dflt_value: string | null; pk: number }>
  const row: Record<string, unknown> = { id: id(), created_at: at(0), updated_at: at(0), created_by: 'ceo', ...vals }
  for (const c of cols) if (c.notnull && !c.pk && c.dflt_value === null && row[c.name] === undefined) row[c.name] = c.type === 'INTEGER' ? 1 : 'x'
  const names = Object.keys(row).filter((k) => cols.some((c) => c.name === k))
  w.env.db.prepare(`INSERT INTO ${table} (${names.map((n) => `"${n}"`).join(',')}) VALUES (${names.map((n) => `@${n}`).join(',')})`).run(row)
  return row.id as string
}

const PROJECTS = ['AA', 'BB', 'CC', 'ZZ'] as const // BB müşteriye açık, CC çok küçük, ZZ arşivli
const state: Record<string, string> = {}

/** `yaygin` her kayıtta, `orta` onda birinde, `nadir` üç kayıtta; `yalnizis` yalnız işlerde (seyrek tür yolu). */
function text(n: number): string {
  const words = ['yaygin']
  for (let i = Math.floor(rnd() * 6); i > 0; i--) words.push(rnd() < 0.3 ? 'yaygin' : `dolgu${Math.floor(rnd() * 9)}`)
  if (n % 10 === 0) words.push('orta')
  if (n % 97 === 5) words.push('nadir')
  return words.join(' ')
}

beforeAll(async () => {
  w = await b3Env()
  repo = new WorkRepo(asyncOf(w.env.db))
  for (const code of PROJECTS) {
    const p = await w.project(code, code === 'BB' ? { visibility: 'customer' } : {})
    pid[code] = p.id
    state[code] = p.states[0]!.id
  }
  for (const a of [await w.agent('alfa', ['read'], ['AA']), await w.agent('beta', ['read'])]) await a.req('GET', '/chat/channels')
  await w.ceo('GET', '/chat/channels') // kanallar ilk okumada açılır
  w.env.db.transaction(() => {
    const questions: string[] = []
    const diagrams: string[] = []
    for (let n = 0; n < 900; n++) {
      const code = n % 60 === 1 ? 'CC' : PROJECTS[[0, 0, 1, 3][n % 4]!]!
      const u = rnd()
      const type = u < 0.4 ? 'question' : u < 0.75 ? 'issue' : u < 0.85 ? 'decision' : u < 0.9 ? 'spec' : u < 0.95 ? 'document' : 'diagram'
      // updated_at oluşturma sırasından bağımsız: eski kayıt yeni güncellenmiş olabilir
      const updated = at(Math.floor(rnd() * 300 * DAY))
      const base = { project_id: pid[code], key: `${code}-K${n}`, title: `${n % 3 ? '' : 'yaygin '}kayit ${n}`, visibility: n % 5 === 0 ? 'customer' : 'internal', updated_at: updated, archived_at: n % 41 === 0 ? updated : null }
      const body = text(n) + (type === 'issue' ? ' yalnizis' : '')
      if (type === 'question') questions.push(insert('question', { ...base, body, status: n % 7 ? 'answered' : 'open', asked_by: 'ceo' }))
      else if (type === 'issue') insert('issue', { ...base, body, status: n % 6 ? 'todo' : 'done', state_id: state[code], sequence: 100 + n })
      else if (type === 'decision') insert('decision', { ...base, context: body, status: 'accepted' })
      else if (type === 'spec') insert('spec_version', { spec_id: insert('spec', { ...base, status: 'draft', lane: 1, author: 'ceo' }), n: 1, label: 'v1', body, body_hash: 'h', author: 'ceo' })
      else if (type === 'document') insert('document_version', { document_id: insert('document', base), n: 1, format: 'markdown', body, body_hash: 'h', author: 'ceo', source: 'ui', search_text: body })
      else {
        const d = insert('diagram', base)
        insert('diagram_version', { diagram_id: d, n: 1, body: '{"nodes":[],"edges":[]}', body_hash: 'h', author: 'ceo', source: 'ui', search_text: body })
        diagrams.push(d)
      }
    }
    for (let n = 0; n < 60; n++) insert('diagram_pin', { diagram_id: diagrams[n % diagrams.length], node_id: 'a', question_id: questions[n * 3], by: 'ceo', at: at(Math.floor(rnd() * 300 * DAY)) })
    const channels = w.env.db.prepare("SELECT id FROM chat_channel WHERE kind IN ('project', 'dm')").pluck().all() as string[]
    expect(channels.length).toBeGreaterThanOrEqual(6)
    for (let n = 0; n < 110; n++) w.env.db.prepare('INSERT INTO chat_message (id, channel_id, author, body, created_at) VALUES (?, ?, ?, ?, ?)').run(id(), channels[n % channels.length], 'ceo', `${text(n)} mesaj${n}`, at(n * 60_000))
  })()
  const etag = (await w.ceo('GET', '/projects/ZZ')).headers.etag as string
  expect((await w.ceoMatch('PATCH', '/projects/ZZ', etag, { status: 'archived' })).statusCode).toBe(200)
}, 60_000)
afterAll(async () => w?.close())

const WHO: Array<[string, Principal]> = [
  ['CEO', CEO],
  ['müşteri görünümü', CUSTOMER],
  ['ajan AA', agent(['AA'])],
  ['ajan tümü', agent('*', 'beta')],
  ['ajan arşivli', agent(['ZZ'])],
  ['ajan projesiz', agent([])],
]
const FILTERS: Array<[string, Omit<SearchInput, 'q'>]> = [
  ['süzgeçsiz', {}],
  ['küçük proje', { project: ['CC'] }],
  ['tek proje', { project: ['AA'] }],
  ['arşivli tek proje', { project: ['ZZ'] }],
  ['arşivli dahil çok proje', { project: ['AA', 'ZZ'] }],
  ['bilinmeyen proje', { project: ['YOK'] }],
  ['durum', { status: ['open', 'done'] }],
  ['tarih', { from: '2026-03-01', to: '2026-04-15' }],
  ['tür', { type: ['issue', 'chat', 'pin'] }],
  ['en yeni önce', { sort: 'recent' }],
  ['küçük proje + en yeni', { project: ['CC'], sort: 'recent' }],
  ['tür + sayfa', { type: ['question', 'decision'], offset: 15, limit: 10 }],
]
const QUERIES = ['nadir', 'orta', 'yaygin', 'yalnizis', 'yaygin orta', 'yayg', 'd', 'yokboylekelime', '!!']

describe('K-5 eşdeğerlik', () => {
  it.each(WHO)('%s: hiçbir tür sınırı aşmıyorsa öğe, sıra, toplam ve sayılar eski uygulamayla birebir aynı', async (_n, p) => {
    const ref = new ReferenceSearch(w.env.db, repo)
    const now = new SearchService(asyncOf(w.env.db), repo)
    for (const q of QUERIES) for (const [name, f] of FILTERS) expect(await asSystem(() => now.search(p, { q, limit: 50, ...f })), `${q} / ${name}`).toEqual(await asSystem(() => ref.search(p, { q, limit: 50, ...f })))
  })

  it.each(WHO)('%s: sınır aşılınca tür başına en yeni N eşleşme puanlanır (yalın tanımla aynı sonuç)', async (_n, p) => {
    const ref = new ReferenceSearch(w.env.db, repo, CAP)
    const now = new SearchService(asyncOf(w.env.db), repo, CAP)
    for (const q of QUERIES) for (const [name, f] of FILTERS) expect(await asSystem(() => now.search(p, { q, limit: 50, ...f })), `${q} / ${name}`).toEqual(await asSystem(() => ref.search(p, { q, limit: 50, ...f })))
  })
})

describe('K-5 sınır', () => {
  it('sabit 2000; spec alt sınırı 500', () => {
    expect(SEARCH_CANDIDATE_CAP).toBeLessThanOrEqual(2000)
    expect(SEARCH_CANDIDATE_CAP).toBeGreaterThanOrEqual(500)
  })

  it('yaygın kelime: sayılar sınırda durur, capped true; seyrek kelime ve dar süzgeç: false', async () => {
    const svc = new SearchService(asyncOf(w.env.db), repo, CAP)
    const r = await asSystem(() => svc.search(CEO, { q: 'yaygin' }))
    expect(r.capped).toBe(true)
    expect(r.counts).toMatchObject({ issue: CAP, question: CAP })
    expect(r.total).toBe(SEARCH_TYPES.reduce((n, t) => n + r.counts[t]!, 0))
    for (const t of SEARCH_TYPES) expect(r.counts[t]).toBeLessThanOrEqual(CAP)
    expect((await asSystem(() => svc.search(CEO, { q: 'nadir' }))).capped).toBe(false)
    expect((await asSystem(() => svc.search(CEO, { q: 'yaygin', project: ['CC'] }))).capped).toBe(false)
    expect(await asSystem(() => svc.search(CEO, { q: 'yokboylekelime' }))).toMatchObject({ items: [], total: 0, capped: false, cappedTypes: [] })
  })

  it('capped yalnız SEÇİLİ türlerden biri kesildiyse true; cappedTypes seçili olsun olmasın kesilen her türü söyler', async () => {
    const all = (await asSystem(() => new SearchService(asyncOf(w.env.db), repo).search(CEO, { q: 'yaygin' }))).counts // sınırsız (veri 2000'in altında)
    const nonzero = SEARCH_TYPES.filter((t) => all[t]! > 0)
    const small = nonzero.reduce((a, t) => (all[t]! < all[a]! ? t : a))
    const cap = all[small]!
    const cut = nonzero.filter((t) => all[t]! > cap)
    expect(cut.length).toBeGreaterThan(0)
    const svc = new SearchService(asyncOf(w.env.db), repo, cap)
    expect(await asSystem(() => svc.search(CEO, { q: 'yaygin', type: [cut[0]!] }))).toMatchObject({ capped: true, cappedTypes: cut })
    // seçili tür kesilmedi: sayfa "çok eşleşme" demez, ama diğer sekmelerin sayısı alt sınırdır ve cappedTypes bunu söyler
    expect(await asSystem(() => svc.search(CEO, { q: 'yaygin', type: [small] }))).toMatchObject({ capped: false, cappedTypes: cut, total: cap })
    expect(await asSystem(() => svc.search(CEO, { q: 'yaygin', type: [small, cut[0]!] }))).toMatchObject({ capped: true, cappedTypes: cut })
  })

  it('tam sınırdaki tür kesilmiş sayılmaz', async () => {
    const all = await asSystem(() => new SearchService(asyncOf(w.env.db), repo).search(CEO, { q: 'yaygin', type: ['decision'], project: ['AA'] }))
    const types = Object.values(all.counts)
    const top = Math.max(...types)
    expect(await asSystem(() => new SearchService(asyncOf(w.env.db), repo, top).search(CEO, { q: 'yaygin', project: ['AA'] }))).toMatchObject({ capped: false, counts: all.counts })
    expect(await asSystem(() => new SearchService(asyncOf(w.env.db), repo, top - 1).search(CEO, { q: 'yaygin', project: ['AA'] }))).toMatchObject({ capped: true })
  })

  it('"en yeni" değişiklik tarihidir: bugün güncellenen eski kayıt sort=recent başında ve aday kümesinde', async () => {
    const svc = new SearchService(asyncOf(w.env.db), repo, CAP)
    const old = w.env.db.prepare("SELECT t.id FROM question t JOIN search_doc sd ON sd.record_id = t.id AND sd.type = 'question' WHERE t.project_id = ? AND t.archived_at IS NULL ORDER BY sd.id LIMIT 1").pluck().get(pid.AA) as string
    const before = w.env.db.prepare('SELECT updated_at FROM question WHERE id = ?').pluck().get(old)
    w.env.db.prepare('UPDATE question SET updated_at = ? WHERE id = ?').run('2026-12-31T00:00:00.000Z', old)
    try {
      expect((await asSystem(() => svc.search(CEO, { q: 'yaygin', sort: 'recent' }))).items[0]!.id).toBe(old)
      const ids: string[] = []
      for (const i of [0, 1]) ids.push(...(await asSystem(() => svc.search(CEO, { q: 'yaygin', type: ['question'], limit: 10, offset: i * 10 }))).items.map((x) => x.id))
      expect(ids).toContain(old)
    } finally {
      w.env.db.prepare('UPDATE question SET updated_at = ? WHERE id = ?').run(before, old)
    }
  })

  it('sayfalama adaylar içinde: sayfalar örtüşmez, aday sayısını verir, sonrası boş', async () => {
    const svc = new SearchService(asyncOf(w.env.db), repo, CAP)
    for (const sort of ['relevance', 'recent'] as const) {
      const seen: string[] = []
      let total = 0
      for (let offset = 0; offset <= 500; offset += 7) {
        const r = await asSystem(() => svc.search(CEO, { q: 'yaygin', limit: 7, offset, sort }))
        total = r.total
        seen.push(...r.items.map((i) => `${i.type}:${i.id}`))
      }
      expect(seen.length).toBe(total)
      expect(new Set(seen).size).toBe(total)
    }
  })
})

describe('kapsam (REQ-4) sınırlı yolda da geçerli', () => {
  const projectsOf = async (p: Principal, f: Omit<SearchInput, 'q'> = {}): Promise<Set<string | null>> => {
    const svc = new SearchService(asyncOf(w.env.db), repo, CAP)
    const out = new Set<string | null>()
    for (let offset = 0; offset <= 500; offset += 50) for (const i of (await asSystem(() => svc.search(p, { q: 'yaygin', limit: 50, offset, ...f }))).items) out.add(i.projectId)
    return out
  }
  it('arşivli proje yalnız CEO tek başına adlandırınca açılır', async () => {
    expect(await projectsOf(CEO, { project: ['ZZ'] })).toEqual(new Set([pid.ZZ]))
    expect((await projectsOf(CEO)).has(pid.ZZ!)).toBe(false)
    expect(await projectsOf(CEO, { project: ['AA', 'ZZ'] })).toEqual(new Set([pid.AA]))
    for (const p of [CUSTOMER, agent('*', 'beta'), agent(['ZZ'])]) expect((await projectsOf(p, { project: ['ZZ'] })).size).toBe(0)
  })
  it('ajan yalnız kendi DM kanalını, müşteri görünümü hiç sohbet görmez', async () => {
    const dm = w.env.db.prepare("SELECT id, agent_id FROM chat_channel WHERE kind = 'dm'").all() as Array<{ id: string; agent_id: string }>
    const own = dm.find((c) => c.agent_id === 'alfa')!.id
    const svc = new SearchService(asyncOf(w.env.db), repo, CAP)
    const hits = (await asSystem(() => svc.search(agent(['AA']), { q: 'yaygin', type: ['chat'], limit: 50 }))).items
    expect(hits.length).toBeGreaterThan(0)
    for (const h of hits) expect(h.projectId === pid.AA || h.parentId === own).toBe(true)
    expect((await asSystem(() => svc.search(CUSTOMER, { q: 'yaygin' }))).counts.chat).toBe(0)
  })
})

it('HTTP yanıtı sözleşmeye uyar ve capped taşır', async () => {
  const r = await w.ceo('GET', '/search?q=nadir')
  expect(r.statusCode).toBe(200)
  expect(r.json()).toHaveProperty('capped', false)
  expect(SearchResponse.safeParse(r.json()).success).toBe(true)
})

import { asSystem } from '../helpers.js'
import { afterEach, describe, expect, it } from 'vitest'
import { fetchPlaneDump, mapState, type PlDump } from '../../src/import/plane.js'
import { verifyPlane } from '../../src/import/verify.js'
import { b3Env, body, type B3Env } from './env.js'
import { planeDump } from './fixtures/plane-dump.js'

// WP-1 (spec-0006): Plane içe aktarıcı; idempotent, CEO düzeltmesi ezilmez, anahtar/sayaç/zaman korunur, ağ yalnız sahte fetch.
let w: B3Env
afterEach(async () => w?.close())

const OPTS = { memberMap: { 'Göktuğ Oktay': 'ceo', 'Ayşe Kaya': 'backend-agent', 'ceo@example.com': 'ceo' } }
const run = (d: PlDump = planeDump()) => asSystem(() => w.env.services.planeImporter.import(d, OPTS))
const tables = () => Object.fromEntries(['project', 'issue', 'issue_label', 'issue_module', 'issue_relation', 'issue_activity', 'comment', 'cycle', 'module', 'label', 'import_map', 'audit_event'].map((t) => [t, w.count(t)]))
const omit = <T extends object>(o: T, ...keys: string[]): Partial<T> => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k))) as Partial<T>
const issue = (key: string) => w.env.db.prepare('SELECT * FROM issue WHERE key = ?').get(key) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

describe('mapState', () => {
  it('Plane durum grubu TabTab durumuna eşlenir', () => {
    expect([mapState('backlog', 'x'), mapState('unstarted', 'x'), mapState('started', 'Devam'), mapState('started', 'In Review'), mapState('started', 'Engelli'), mapState('completed', 'x'), mapState('cancelled', 'x')]).toEqual(['backlog', 'todo', 'doing', 'review', 'blocked', 'done', 'canceled'])
  })
})

describe('Plane aktarımı', () => {
  it('spec-0043 AC-7: döngü kapatan bağımlılık yazılmaz, raporda uyarı vardır, doğrulama eksik saymaz', async () => {
    w = await b3Env()
    const d = planeDump()
    const issues = d.projects[0]!.issues!
    const of = (id: string) => issues.find((i) => i.id === id)!
    of('i52').relations = { ...of('i52').relations, blocking: ['i54'] }
    of('i54').relations = { ...of('i54').relations, blocking: ['i51'] }
    const r = await run(d)
    expect(r.warnings.filter((x) => x.includes('döngü'))).toHaveLength(1)
    expect(w.count('issue_relation', "type = 'blocked_by'")).toBe(2)
    const v = await asSystem(() => verifyPlane(w.env.adb, d, OPTS))
    expect(v.checks.find((c) => c.name === 'ilişki')).toMatchObject({ ok: true })
  })

  it('proje, durum, etiket, cycle, modül, iş, alt iş, ilişki, yorum taşınır; anahtar, zaman, atanan, sayaç korunur', async () => {
    w = await b3Env()
    const r = await run()
    expect(r.projects).toEqual([{ identifier: 'SRI', project: 'SRI', projectCreated: true }])
    expect(r.issues).toEqual({ created: 8, updated: 0, unchanged: 0, conflict: 0 })
    expect(r.cycles).toEqual({ created: 1, unchanged: 0 })
    expect(r.modules).toEqual({ created: 1, unchanged: 0 })
    expect(r.comments.added).toBe(3)
    expect(r.relations.added).toBe(2) // 51-52 (iki taraf bildirse de bir çift), 52-54

    const i51 = issue('SRI-51')
    expect(i51).toMatchObject({ sequence: 51, status: 'backlog', priority: 'urgent', created_at: '2026-10-01T09:00:00.000Z', updated_at: '2026-10-05T09:00:00.000Z', start_date: '2026-10-02', due: '2026-10-10', estimate: 3, created_by: 'plane:Göktuğ Oktay' })
    expect(i51.body).toContain('## Amaç')
    expect(i51.body).toContain('**filtresi**')
    expect(i51.body).toContain('[bağlantı](https://ok.example)')
    expect(i51.body).not.toMatch(/script/)
    expect(Object.fromEntries(['SRI-52', 'SRI-53', 'SRI-54', 'SRI-55', 'SRI-56', 'SRI-57'].map((k) => [k, issue(k).status]))).toEqual({ 'SRI-52': 'review', 'SRI-53': 'done', 'SRI-54': 'canceled', 'SRI-55': 'todo', 'SRI-56': 'blocked', 'SRI-57': 'doing' })
    // atanan: ilk atanan; kalanlar not yorumunda
    expect(i51.assignee).toBe('ceo')
    expect(issue('SRI-52').assignee).toBe('backend-agent')
    expect(w.env.db.prepare("SELECT text, author FROM comment WHERE record_id = ? AND author = 'system:import-plane'").all(i51.id)).toEqual([{ text: 'Plane ek atananlar: Ayşe Kaya, Mehmet', author: 'system:import-plane' }])
    // alt iş, cycle, modül, etiket
    expect(issue('SRI-52').parent_id).toBe(i51.id)
    expect((w.env.db.prepare('SELECT key FROM cycle').get() as { key: string }).key).toBe('SRI-C1')
    expect(i51.cycle_id).not.toBeNull()
    expect(w.count('issue_module')).toBe(2)
    expect(w.count('issue_label', 'issue_id = ?', i51.id)).toBe(2)
    expect(w.env.db.prepare('SELECT lead FROM module').get()).toEqual({ lead: 'backend-agent' })
    // ilişki iki yönlü
    expect(w.env.db.prepare('SELECT a.key AS f, b.key AS t, r.type FROM issue_relation r JOIN issue a ON a.id = r.from_id JOIN issue b ON b.id = r.to_id ORDER BY f, t').all()).toEqual([
      { f: 'SRI-51', t: 'SRI-52', type: 'blocks' },
      { f: 'SRI-52', t: 'SRI-51', type: 'blocked_by' },
      { f: 'SRI-52', t: 'SRI-54', type: 'relates' },
      { f: 'SRI-54', t: 'SRI-52', type: 'relates' },
    ])
    // yorumlar: yazar eşlenir, zaman korunur
    expect(w.env.db.prepare("SELECT author, text, at FROM comment WHERE record_id = ? AND author LIKE 'plane:%' ORDER BY at").all(i51.id)).toEqual([
      { author: 'plane:Ayşe Kaya', text: 'Başlıyorum', at: '2026-10-02T10:00:00.000Z' },
      { author: 'plane:Göktuğ Oktay', text: 'Tamam _devam_', at: '2026-10-03T10:00:00.000Z' },
    ])
    // ek üst verisi
    expect(w.env.db.prepare("SELECT text FROM comment WHERE record_id = ? AND author = 'system:import-plane'").get(issue('SRI-53').id)).toEqual({ text: 'Plane ekleri (yalnız üst veri, dosya içeriği aktarılmadı): ornek.pdf (2048 bayt)' })

    // sayaç: yeni iş SRI-121
    const p = body(await w.ceo('GET', '/projects/SRI')) as { id: string }
    const created = await w.ceo('POST', '/issues', { body: { projectId: p.id, title: 'Yeni iş' } })
    expect(created.statusCode, created.body).toBe(201)
    expect(body(created).key).toBe('SRI-121')

    // denetim: özet satırı system principal, via=cli (+ yük `via: import`); zincir sağlam
    const a = w.env.auditRows("action = 'importPlane'")
    expect(a.map((x) => [x.actor_kind, x.via])).toEqual([['system', 'cli']])
    expect(JSON.parse(a[0]!.payload_json as string)).toMatchObject({ via: 'import', source: 'plane' })
    expect(body(await w.ceo('GET', '/audit/verify')).ok).toBe(true)
    expect(body(await w.ceo('GET', '/search?q=filtresi')).items.map((i: { type: string }) => i.type)).toContain('issue')
  })

  it('İKİNCİ ÇALIŞTIRMA kopya üretmez: hiçbir tablo değişmez, denetim satırı eklenmez', async () => {
    w = await b3Env()
    await run()
    const before = tables()
    const r2 = await run()
    expect(tables()).toEqual(before)
    expect(r2.issues).toEqual({ created: 0, updated: 0, unchanged: 8, conflict: 0 })
    expect(r2.comments.added + r2.relations.added + r2.notes.assignees + r2.notes.attachments + r2.labels.created).toBe(0)
    expect(r2.projects[0]!.projectCreated).toBe(false)
    await run()
    expect(tables()).toEqual(before)
  })

  it('Plane değişir, CEO araya girmediyse güncellenir; CEO düzeltmesi ezilmez', async () => {
    w = await b3Env()
    await run()
    expect((await run(planeDump({ title51: 'Panoya tarih filtresi ekle' }))).issues).toEqual({ created: 0, updated: 1, unchanged: 7, conflict: 0 })
    expect(issue('SRI-51').title).toBe('Panoya tarih filtresi ekle')
    expect(issue('SRI-51').version).toBe(2)
    // CEO TabTab'ta düzeltir
    w.env.db.prepare("UPDATE issue SET title = 'CEO başlığı', version = version + 1 WHERE key = 'SRI-51'").run()
    const before = tables()
    const r = await run(planeDump({ title51: 'Plane yine değişti' }))
    expect(r.issues).toEqual({ created: 0, updated: 0, unchanged: 7, conflict: 1 })
    expect(issue('SRI-51').title).toBe('CEO başlığı')
    expect(r.warnings.join('\n')).toContain("SRI-51: TabTab'ta düzeltilmiş")
    expect(tables()).toEqual(before)
    await run(planeDump({ title51: 'Plane yine değişti' }))
    expect(tables()).toEqual(before)
  })

  it('--map ile mevcut projeye bağlanır; geçersiz tanımlayıcı uyarıyla atlanır', async () => {
    w = await b3Env()
    await w.project('SR')
    const r = await asSystem(() => w.env.services.planeImporter.import(planeDump(), { projectMap: { SRI: 'SR' } }))
    expect(r.projects).toEqual([{ identifier: 'SRI', project: 'SR', projectCreated: false }])
    expect(issue('SR-51')).toBeTruthy()
    const bad = planeDump()
    bad.projects[0]!.identifier = 'SR1'
    bad.projects[0]!.id = 'p9'
    bad.projects[0]!.name = 'Başka'
    const r2 = await asSystem(() => w.env.services.planeImporter.import(bad))
    expect(r2.projects).toEqual([])
    expect(r2.warnings[0]).toContain('Proje atlandı')
  })
})

describe('Plane --fetch (sahte API)', () => {
  it('REST v1 uçlarından dump üretir; yalnız verilen fetch kullanılır, belirteç başlıkta', async () => {
    const d = planeDump()
    const p = d.projects[0]!
    const seen: string[] = []
    let key = ''
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } })
    const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = new URL(String(input))
      seen.push(u.pathname)
      key = (init?.headers as Record<string, string>)['x-api-key']!
      const path = u.pathname.replace('/api/v1/', '')
      if (path === 'workspaces/sr/members/') return json(d.members!.map((m) => ({ member: m })))
      if (path === 'workspaces/sr/projects/') return json({ results: [{ id: p.id, identifier: p.identifier, name: p.name, description: p.description }], next_page_results: false })
      if (path.endsWith('/states/')) return json(p.states)
      if (path.endsWith('/labels/')) return json(p.labels)
      if (path.endsWith('/cycles/')) return json(p.cycles!.map((c) => omit(c, 'issue_ids')))
      if (/cycles\/c1\/cycle-issues\/$/.test(path)) return json((p.cycles![0]!.issue_ids ?? []).map((id) => ({ id, issue: id })))
      if (path.endsWith('/modules/')) return json(p.modules!.map((m) => omit(m, 'issue_ids')))
      if (/modules\/m1\/module-issues\/$/.test(path)) return json((p.modules![0]!.issue_ids ?? []).map((id) => ({ issue: id })))
      if (/projects\/p1\/issues\/$/.test(path)) {
        const all = p.issues!.map((i) => omit(i, 'comments', 'attachments', 'relations'))
        return u.searchParams.get('cursor') ? json({ results: all.slice(4), next_page_results: false }) : json({ results: all.slice(0, 4), next_page_results: true, next_cursor: 'c2' })
      }
      const im = /issues\/(i\d+)\/(comments|relations|issue-attachments)\/$/.exec(path)
      if (im) {
        const it = p.issues!.find((x) => x.id === im[1])!
        return json(im[2] === 'comments' ? (it.comments ?? []) : im[2] === 'relations' ? (it.relations ?? {}) : (it.attachments ?? []))
      }
      return new Response('yok', { status: 404 })
    }) as typeof fetch
    const got = await fetchPlaneDump({ baseUrl: 'https://plane.invalid/', token: 'gizli-belirtec', workspace: 'sr', fetchFn: fake })
    expect(key).toBe('gizli-belirtec')
    expect(seen.every((x) => x.startsWith('/api/v1/'))).toBe(true)
    expect(got.projects[0]!.issues).toHaveLength(8)
    expect(got.members!.map((m) => m.display_name)).toEqual(['Göktuğ Oktay', 'Ayşe Kaya', 'Mehmet'])
    w = await b3Env()
    const r = await run(got)
    expect(r.issues.created).toBe(8)
    expect(r.relations.added).toBe(2)
    expect(r.comments.added).toBe(3)
  })
})

describe('import-verify (Plane)', () => {
  it('aktarım sonrası eşit; kayıt silinirse uyuşmazlık', async () => {
    w = await b3Env()
    await run()
    const ok = await verifyPlane(w.env.adb, planeDump())
    expect(ok.mismatches).toEqual([])
    expect(ok.ok).toBe(true)
    expect(ok.checks.find((c) => c.name === 'iş')).toEqual({ name: 'iş', expected: 8, actual: 8, ok: true })
    expect(ok.checks.find((c) => c.name === 'ilişki')!.expected).toBe(4)
    w.env.db.prepare("DELETE FROM import_map WHERE source = 'plane:issue' AND source_id = 'i55'").run()
    const bad = await verifyPlane(w.env.adb, planeDump())
    expect(bad.ok).toBe(false)
    expect(bad.mismatches).toContain('iş yok: SRI-55')
    expect((await verifyPlane(w.env.adb, { projects: [{ id: 'yok', identifier: 'YOK', name: 'Yok' }] })).ok).toBe(false)
  })
})

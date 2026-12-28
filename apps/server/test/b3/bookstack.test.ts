import { asSystem } from '../helpers.js'
import { afterEach, describe, expect, it } from 'vitest'
import { fetchBookStackDump, htmlToMarkdown, htmlToText, norm, type BsDump, type ImportReport } from '../../src/import/bookstack.js'
import { b3Env, body, etagOf, type B3Env } from './env.js'

// KA-B3-4 (kabul 5): BookStack rafları yorumlarıyla aktarılır; açık/cevaplı durum korunur; ikinci çalıştırma kopya üretmez;
// CEO düzeltmesi ezilmez.
let w: B3Env
afterEach(async () => w?.close())

const index = (name: string) => ({ id: `idx-${name}`, name, markdown: '| # | Başlık |\n|---|---|\n| 1 | x |' })

function dump(over: { s2InAnswered?: boolean; doc?: string; s1Comment?: boolean } = {}): BsDump {
  return {
    shelves: [
      {
        id: 1,
        name: 'Atlas Stok',
        description: 'Ana ürün',
        books: [
          {
            id: 10,
            name: 'Sorular',
            pages: [
              index('Sorular'),
              { id: 101, name: 'S-1 · Hangi veritabanı?', markdown: '## Bağlam\n\nSQLite mı Postgres mi?\n\n<script>alert(1)</script>', comments: [{ id: 1001, author: 'Ajan', text: 'Öneri: SQLite', created_at: '2026-11-01T10:00:00.000Z' }] },
              ...(over.s2InAnswered ? [] : [{ id: 102, name: 'S-2 · Kuyruk nerede?', markdown: 'Kuyruk için ne kullanalım?', comments: [] }]),
            ],
          },
          {
            id: 11,
            name: 'Cevaplananlar',
            pages: [
              index('Cevaplananlar'),
              {
                id: 103,
                name: 'S-3 · Sunucu dili?',
                markdown: 'Hangi dil?',
                comments: [
                  { id: 1031, author: 'Göktuğ', html: '<p>Node <strong>olsun</strong></p>', created_at: '2026-11-02T10:00:00.000Z' },
                  { id: 1032, author: 'Ajan', text: 'Tamam, Node.' },
                ],
              },
              ...(over.s2InAnswered ? [{ id: 102, name: 'S-2 · Kuyruk nerede?', markdown: 'Kuyruk için ne kullanalım?', comments: [{ id: 1021, author: 'Göktuğ', text: 'SQLite içinde', created_at: '2026-11-03T10:00:00.000Z' }] }] : []),
            ],
          },
          {
            id: 12,
            name: 'Beklenenler',
            pages: [index('Beklenenler'), { id: 104, name: 'B-1 · Alan adı al', markdown: 'tabtab.home.arpa için DNS', comments: [] }, { id: 105, name: 'B-2 · Sertifika', markdown: 'CA kur', comments: [{ id: 1051, author: 'Göktuğ', text: 'yaptım' }] }],
          },
          {
            id: 13,
            name: 'Mimari',
            pages: [
              {
                id: 106,
                name: 'Genel bakış',
                html: '<h1>Genel bakış</h1><p>Sistem <em>basit</em> ve <a href="https://ok.example">bağlı</a>.</p><script>alert(1)</script><ul><li>bir</li><li>iki</li></ul><p><img src="x" onerror="alert(1)"></p>',
                comments: [{ id: 1061, author: 'Göktuğ', text: 'Güzel', created_at: '2026-11-04T10:00:00.000Z' }],
              },
            ],
          },
          { id: 14, name: 'Belgeler', pages: [{ id: 107, name: 'Kurulum', markdown: over.doc ?? '# Kurulum\n\nadım 1', comments: [{ id: 1071, author: 'Ajan', text: 'Not' }] }] },
        ],
      },
      { id: 2, name: 'Güney Analiz', books: [{ id: 20, name: 'Belgeler', pages: [{ id: 201, name: 'Yol haritası', markdown: 'plan', comments: [] }] }] },
    ],
  }
}

const tableCounts = () => ({
  project: w.count('project'),
  document: w.count('document'),
  document_version: w.count('document_version'),
  document_comment: w.count('document_comment'),
  question: w.count('question'),
  question_answer: w.count('question_answer'),
  comment: w.count('comment'),
  expectation: w.count('expectation'),
  proposal: w.count('proposal'),
  import_map: w.count('import_map'),
  audit: w.count('audit_event'),
})

const run = (d: BsDump = dump()): Promise<ImportReport> => asSystem(() => w.env.services.importer.import(d, { projectMap: { 'Atlas Stok': 'SR' }, ceoName: 'Göktuğ' }))

describe('BookStack aktarımı', () => {
  it('raflar, kitaplar, sayfalar ve yorumlar taşınır; açık sorular açık, cevaplananlar cevaplı; beklenenler; dizin sayfaları atlanır', async () => {
    w = await b3Env()
    await w.project('SR')
    const r = await run()
    expect(r.shelves).toEqual([
      { shelf: 'Atlas Stok', project: 'SR', projectCreated: false },
      { shelf: 'Güney Analiz', project: 'GUNEY', projectCreated: true },
    ])
    expect(r.documents).toEqual({ created: 3, updated: 0, unchanged: 0, conflict: 0 })
    expect(r.questions).toEqual({ created: 3, answered: 1, unchanged: 0 })
    expect(r.expectations).toEqual({ created: 2, done: 1, unchanged: 0 })
    expect(r.skipped.index).toBe(3)
    expect(r.comments.added).toBe(1 + 2 + 1 + 1) // S-1 (1) + S-3 (2) + Mimari (1) + Kurulum (1)

    // sorular: anahtar BookStack numarasını korur, durum doğru, cevap CEO'nun yorumundan
    const qs = body(await w.ceo('GET', '/questions?project=SR&limit=50')).items as Array<{ key: string; status: string; title: string }>
    expect(Object.fromEntries(qs.map((q) => [q.key, q.status]))).toEqual({ 'SR-S1': 'open', 'SR-S2': 'open', 'SR-S3': 'answered' })
    expect(qs.find((q) => q.key === 'SR-S1')!.title).toBe('Hangi veritabanı?')
    const s3 = w.env.db.prepare("SELECT a.custom, a.by FROM question_answer a JOIN question q ON q.id = a.question_id WHERE q.key = 'SR-S3'").get()
    expect(s3).toEqual({ custom: 'Node olsun', by: 'ceo' })
    // soru gövdesi süzülür; yorumlar kaydedilir
    const s1 = w.env.db.prepare("SELECT id, body, asked_by FROM question WHERE key = 'SR-S1'").get() as { id: string; body: string; asked_by: string }
    expect(s1.body).toContain('SQLite mı Postgres mi?')
    expect(s1.body).not.toMatch(/script/)
    expect(s1.asked_by).toBe('system:import-bookstack')
    expect(w.env.db.prepare("SELECT author, text, at FROM comment WHERE record_id = ?").all(s1.id)).toEqual([{ author: 'bookstack:Ajan', text: 'Öneri: SQLite', at: '2026-11-01T10:00:00.000Z' }])
    // açık soru CEO'nun açık soru sayacına yansır
    expect(body(await w.ceo('GET', '/counters')).questions).toBe(2)
    // sayaç yükseltildi: yeni soru SR-S4
    expect(body(await w.ceo('POST', '/questions', { body: { projectId: (await w.ceo('GET', '/projects/SR')).json().id, title: 'Yeni' } })).key).toBe('SR-S4')

    // beklenenler
    const ex = body(await w.ceo('GET', '/expectations?project=SR')).items as Array<{ key: string; status: string }>
    expect(Object.fromEntries(ex.map((e) => [e.key, e.status]))).toEqual({ 'SR-B1': 'open', 'SR-B2': 'done' })

    // belgeler: HTML dönüştürülüp süzülür, tür kitaptan, yorumlar document_comment
    const docs = body(await w.ceo('GET', '/documents?project=SR')).items as Array<{ id: string; title: string; kind: string; book: string; sourcePath: string }>
    expect(docs.map((d) => [d.title, d.kind, d.book]).sort()).toEqual([['Genel bakış', 'mimari', 'Mimari'], ['Kurulum', 'belge', 'Belgeler']])
    const overview = body(await w.ceo('GET', `/documents/${docs.find((d) => d.title === 'Genel bakış')!.id}`))
    expect(overview.body).toContain('# Genel bakış')
    expect(overview.body).toContain('_basit_')
    expect(overview.body).toContain('[bağlı](https://ok.example)')
    expect(overview.body).toContain('- bir')
    expect(overview.body).not.toMatch(/script|onerror|<img/)
    expect(overview.sourcePath).toBe('bookstack:page:106')
    expect(body(await w.ceo('GET', `/documents/${overview.id}/comments`))).toMatchObject([{ author: 'bookstack:Göktuğ', text: 'Güzel', visibility: 'internal' }])
    expect(w.env.db.prepare('SELECT source FROM document_version WHERE document_id = ?').get(overview.id)).toEqual({ source: 'import' })
    expect(body(await w.ceo('GET', '/documents?project=GUNEY')).total).toBe(1)

    // arama: aktarılan sayfa bulunur
    expect(body(await w.ceo('GET', '/search?q=basit')).items.map((i: { type: string }) => i.type)).toEqual(['document'])
    // denetim: raf başına bir özet satırı, system principal, via=cli
    expect(w.env.auditRows("action = 'importBookStack'").map((a) => [a.actor_kind, a.via])).toEqual([['system', 'cli'], ['system', 'cli']])
    expect(body(await w.ceo('GET', '/audit/verify')).ok).toBe(true)
  })

  it('İKİNCİ ÇALIŞTIRMA kopya üretmez: hiçbir tablo değişmez, denetim satırı eklenmez', async () => {
    w = await b3Env()
    await w.project('SR')
    await run()
    const before = tableCounts()
    const r2 = await run()
    expect(tableCounts()).toEqual(before)
    expect(r2.documents).toEqual({ created: 0, updated: 0, unchanged: 3, conflict: 0 })
    expect(r2.questions).toEqual({ created: 0, answered: 0, unchanged: 3 })
    expect(r2.expectations).toEqual({ created: 0, done: 0, unchanged: 2 })
    expect(r2.comments.added).toBe(0)
    expect(r2.shelves.every((s) => !s.projectCreated)).toBe(true)
    const r3 = await run()
    expect(tableCounts()).toEqual(before)
    expect(r3.documents.unchanged).toBe(3)
  })

  it('kaynak değişir, CEO araya girmediyse yeni sürüm; CEO düzeltmesi ezilmez (çakışma + öneri, tekrar çalıştırmada çoğalmaz)', async () => {
    w = await b3Env()
    await w.project('SR')
    await run()
    const kurulum = () => w.env.db.prepare("SELECT id, current_version, sync_state FROM document WHERE source_path = 'bookstack:page:107'").get() as { id: string; current_version: number; sync_state: string }
    // CEO araya girmedi: güncelleme
    expect((await run(dump({ doc: '# Kurulum\n\nadım 1 ve 2' }))).documents).toEqual({ created: 0, updated: 1, unchanged: 2, conflict: 0 })
    expect(kurulum()).toMatchObject({ current_version: 2, sync_state: 'clean' })

    // CEO uygulamada düzeltir
    const id = kurulum().id
    const g = await w.ceo('GET', `/documents/${id}`)
    await w.ceoMatch('PATCH', `/documents/${id}`, etagOf(g), { body: '# Kurulum\n\nCEO düzeltmesi' })
    const before = tableCounts()

    // BookStack'te yine değişir: ezilmez
    const r = await run(dump({ doc: '# Kurulum\n\nadım 1, 2 ve 3' }))
    expect(r.documents).toEqual({ created: 0, updated: 0, unchanged: 2, conflict: 1 })
    expect(body(await w.ceo('GET', `/documents/${id}`))).toMatchObject({ body: '# Kurulum\n\nCEO düzeltmesi', versionN: 3, syncState: 'conflict', pendingProposals: 1 })
    expect(tableCounts().proposal).toBe(before.proposal + 1)
    // tekrar tekrar: öneri çoğalmaz
    await run(dump({ doc: '# Kurulum\n\nadım 1, 2 ve 3' }))
    await run(dump({ doc: '# Kurulum\n\nadım 1, 2 ve 3' }))
    expect(tableCounts().proposal).toBe(before.proposal + 1)
    expect(tableCounts().document_version).toBe(before.document_version)
  })

  it('durum korunur: TabTab\'ta cevaplanan soru BookStack\'te açık görünse de açık kalmaz; BookStack\'te sonradan cevaplanan açık soru cevaplanır; beklenen yaptım ile kapanır', async () => {
    w = await b3Env()
    await w.project('SR')
    await run()
    // CEO S-1'i uygulamada cevaplar (BookStack hâlâ açık diyor)
    const s1 = await w.ceo('GET', '/questions/SR-S1')
    const detail = body(s1)
    const ans = await w.ceoMatch('POST', `/questions/${detail.id}/answer`, etagOf(s1), { custom: 'SQLite', comment: 'tamam' })
    expect(ans.statusCode, ans.body).toBe(200)
    // S-2 BookStack'te cevaplanmış (Cevaplananlar kitabına taşınmış); B-1'e "yaptım" yorumu eklenmiş
    const d2 = dump({ s2InAnswered: true })
    d2.shelves[0]!.books[2]!.pages[1]!.comments = [{ id: 1041, author: 'Göktuğ', text: 'Yaptım, alındı' }]
    const r = await run(d2)
    expect(r.questions).toEqual({ created: 0, answered: 1, unchanged: 2 })
    expect(r.expectations).toMatchObject({ created: 0, done: 1 })
    const st = Object.fromEntries((w.env.db.prepare("SELECT key, status FROM question").all() as Array<{ key: string; status: string }>).map((x) => [x.key, x.status]))
    expect(st).toEqual({ 'SR-S1': 'answered', 'SR-S2': 'answered', 'SR-S3': 'answered' })
    expect(w.env.db.prepare("SELECT a.custom FROM question_answer a JOIN question q ON q.id = a.question_id WHERE q.key = 'SR-S1'").get()).toEqual({ custom: 'SQLite' })
    expect(w.env.db.prepare("SELECT a.custom FROM question_answer a JOIN question q ON q.id = a.question_id WHERE q.key = 'SR-S2'").get()).toEqual({ custom: 'SQLite içinde' })
    expect(w.env.db.prepare("SELECT status, note FROM expectation WHERE key = 'SR-B1'").get()).toEqual({ status: 'done', note: 'Yaptım, alındı' })
    // ve bir daha çalışınca hiçbir şey değişmez
    const before = tableCounts()
    await run(d2)
    expect(tableCounts()).toEqual(before)
  })

  it('numara çakışması: TabTab\'ta SR-S1 zaten varsa aktarılan S-1 yeni numara alır; yeniden çalıştırmada kopya yok', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    await w.ceo('POST', '/questions', { body: { projectId: p.id, title: 'Önceden vardı' } })
    await run()
    const keys = (w.env.db.prepare("SELECT key, title FROM question ORDER BY key").all() as Array<{ key: string; title: string }>).map((q) => `${q.key}:${q.title}`)
    expect(keys).toEqual(['SR-S1:Önceden vardı', 'SR-S2:Hangi veritabanı?', 'SR-S3:Kuyruk nerede?', 'SR-S4:Sunucu dili?'])
    const before = tableCounts()
    await run()
    expect(tableCounts()).toEqual(before)
  })

  it('proje çözümü: açık harita > önceki aktarım > kod/başlık eşleşmesi > yeni; kod çakışması çözülür', async () => {
    w = await b3Env()
    await w.project('GUNEY', { title: 'Güney Analiz' })
    await w.project('KUZEY', { title: 'Başka proje' })
    const d: BsDump = {
      shelves: [
        { id: 'a', name: 'guney-analiz', books: [] },
        { id: 'b', name: 'Kuzey Panel', books: [] },
        { id: 'c', name: 'ornek-calisma', books: [{ id: 1, name: 'Belgeler', pages: [{ id: 1, name: 'A', markdown: 'x' }] }] },
      ],
    }
    const r = await asSystem(() => w.env.services.importer.import(d))
    expect(r.shelves).toEqual([
      { shelf: 'guney-analiz', project: 'GUNEY', projectCreated: false },
      { shelf: 'Kuzey Panel', project: 'KUZEA', projectCreated: true },
      { shelf: 'ornek-calisma', project: 'ORNEK', projectCreated: true },
    ])
    // ikinci çalıştırma: önceki aktarım eşlemesi (raf yeniden adlandırılsa da)
    d.shelves[1]!.name = 'Kuzey Panel v2'
    expect((await asSystem(() => w.env.services.importer.import(d))).shelves[1]).toEqual({ shelf: 'Kuzey Panel v2', project: 'KUZEA', projectCreated: false })
    expect(w.count('project')).toBe(4)
  })
})

describe('yardımcılar', () => {
  it('norm: Türkçe harf, noktalama ve büyük/küçük harf duyarsız', () => {
    expect(norm('Atlas Stok')).toBe('ATLASSTOK')
    expect(norm('Cevaplananlar')).toBe('CEVAPLANANLAR')
    expect(norm('Çözüm ışığı')).toBe('COZUMISIGI')
  })

  it('htmlToMarkdown/htmlToText: başlık, liste, vurgu, kod, tablo, varlıklar; script atılır', () => {
    expect(htmlToMarkdown('<h2>Başlık</h2><p>a &amp; b <strong>k</strong> <code>x</code></p><ul><li>bir</li></ul><pre><code>a &lt; b</code></pre>')).toBe('## Başlık\n\na & b **k** `x`\n\n- bir\n\n```\na < b\n```')
    expect(htmlToMarkdown('<table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td>2</td></tr></table>')).toBe('| a | b |\n| 1 | 2 |')
    expect(htmlToMarkdown('<script>alert(1)</script>düz')).toBe('düz')
    expect(htmlToText('<p>Merhaba&nbsp;<b>dünya</b></p><p>ikinci</p>')).toBe('Merhaba dünya\nikinci')
  })

  it('fetchBookStackDump: raf → kitap → (bölüm içi dahil) sayfa → yorum; Token kimliği; yorum hatası uyarıyla geçilir', async () => {
    const seen: string[] = []
    const auth: string[] = []
    const routes: Record<string, unknown> = {
      'shelves?count=100&offset=0': { data: [{ id: 1, name: 'Raf' }] },
      'shelves/1': { books: [{ id: 5, name: 'Kitap' }] },
      'books/5': { contents: [{ id: 50, type: 'page' }, { id: 60, type: 'chapter', pages: [{ id: 61 }] }] },
      'pages/50': { id: 50, name: 'Bir', markdown: 'md' },
      'pages/61': { id: 61, name: 'İki', html: '<p>h</p>' },
      'comments?filter[commentable_id]=50&filter[commentable_type]=page&count=100&offset=0': { data: [{ id: 9, html: '<p>y</p>', created_by: { name: 'Göktuğ' }, created_at: '2026-01-01T00:00:00Z' }] },
    }
    const fetchFn = (async (url: string, init?: { headers?: Record<string, string> }) => {
      const path = url.replace('https://bs.example/api/', '')
      seen.push(path)
      auth.push(init?.headers?.authorization ?? '')
      const hit = routes[path]
      return hit === undefined ? { ok: false, status: 404, json: async () => ({}) } : { ok: true, status: 200, json: async () => hit }
    }) as unknown as typeof fetch
    const warns: string[] = []
    const d = await fetchBookStackDump({ baseUrl: 'https://bs.example/', tokenId: 'id', tokenSecret: 'sec', fetchFn, onWarn: (m) => warns.push(m) })
    expect(auth.every((a) => a === 'Token id:sec')).toBe(true)
    expect(d.shelves).toEqual([
      {
        id: 1,
        name: 'Raf',
        books: [
          {
            id: 5,
            name: 'Kitap',
            pages: [
              { id: 50, name: 'Bir', markdown: 'md', comments: [{ id: 9, author: 'Göktuğ', html: '<p>y</p>', created_at: '2026-01-01T00:00:00Z' }] },
              { id: 61, name: 'İki', html: '<p>h</p>', comments: [] },
            ],
          },
        ],
      },
    ])
    expect(warns).toHaveLength(1)
    expect(warns[0]).toContain('61')
  })
})

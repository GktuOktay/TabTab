import { asSystem } from '../helpers.js'
import { afterEach, describe, expect, it } from 'vitest'
import { fetchBookStackDump, kindOfPage, parseMasa, type BsDump } from '../../src/import/bookstack.js'
import { verifyBookStack } from '../../src/import/verify.js'
import { EXE, PNG, b3Env, type B3Env } from './env.js'
import { asyncOf } from '../../src/db/async.js'

// WP-2 (spec-0006): kitap türüne göre spec/karar/ister eşlemesi, masa meta, etiket, revizyon, görsel/ek, imza kuralı, doğrulama.
let w: B3Env
afterEach(async () => w?.close())

const png = PNG.toString('base64')

function dump(over: { specBody?: string } = {}): BsDump {
  return {
    shelves: [
      {
        id: 1,
        name: 'Atlas Stok',
        books: [
          {
            id: 30,
            name: "Spec'ler",
            pages: [
              {
                id: 301,
                name: 'spec-0007 · Kapı sertleştirme',
                markdown: `<!-- masa: imzalı;F1;spec -->\n${over.specBody ?? '# Kapı\n\nİmza sırası.'}`,
                tags: [{ name: 'güvenlik' }, { name: 'öncelik', value: 'yüksek' }],
                comments: [
                  { id: 3011, author: 'Göktuğ', text: 'İMZALIYORUM', created_at: '2026-11-05T10:00:00.000Z' },
                  { id: 3012, author: 'Ajan', text: 'Okudum' },
                ],
              },
              { id: 302, name: 'Başka spec', markdown: 'gövde', comments: [] },
            ],
          },
          {
            id: 31,
            name: 'Kararlar',
            pages: [
              { id: 311, name: 'ADR-4 · SQLite seçildi', markdown: '**Durum:** Kabul\n\nSQLite yeterli.', comments: [] },
              { id: 312, name: 'Kuyruk kararı', markdown: 'Öneri aşamasında', comments: [{ id: 3121, author: 'Ajan', text: 'Düşünelim' }] },
            ],
          },
          { id: 32, name: 'İsterler', pages: [{ id: 321, name: 'Raporlama ister', markdown: 'CSV dışa aktarım', comments: [] }] },
          { id: 33, name: 'Raporlar', pages: [{ id: 331, name: 'Haftalık rapor', markdown: 'rapor', comments: [] }] },
          {
            id: 34,
            name: 'Belgeler',
            pages: [
              {
                id: 341,
                name: 'Kurulum',
                markdown: '<!-- masa: taslak;F1;belge -->\n# Kurulum\n\nŞema: ![şema](/uploads/images/gallery/sema.png)\n',
                tags: [{ name: 'kurulum' }],
                revisions: [
                  { id: 1, markdown: '# Kurulum\n\nilk', created_at: '2026-10-01T10:00:00.000Z', created_by: 'Göktuğ', summary: 'ilk' },
                  { id: 2, markdown: '# Kurulum\n\nikinci', created_at: '2026-10-05T10:00:00.000Z', created_by: 'Ajan' },
                  { id: 3, markdown: '# Kurulum\n\nikinci', created_at: '2026-10-06T10:00:00.000Z', created_by: 'Ajan' },
                ],
                images: [{ id: 'im1', name: 'sema.png', url: '/uploads/images/gallery/sema.png', data_base64: png }],
                attachments: [
                  { id: 'at1', name: 'kilavuz.pdf', data_base64: Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n').toString('base64') },
                  { id: 'at2', name: 'virus.exe', data_base64: EXE.toString('base64') },
                  { id: 'at3', name: 'Dış bağlantı', link: 'https://example.com/x' },
                ],
              },
              { id: 342, name: 'Eski kurulum', markdown: '<!-- masa: eskidi -->\neski', comments: [] },
            ],
          },
          { id: 35, name: 'Beklenenler', pages: [{ id: 351, name: 'B-1 · Alan adı', markdown: '<!-- masa: yapıldı;F1 -->\nDNS', comments: [] }] },
        ],
      },
    ],
  }
}

const run = async (d: BsDump = dump()) => asSystem(() => w.env.services.importer.importAsync(d, { projectMap: { 'Atlas Stok': 'SR' } }))
const tables = () => Object.fromEntries(['project', 'document', 'document_version', 'document_comment', 'spec', 'spec_version', 'signature', 'decision', 'comment', 'expectation', 'file', 'import_map', 'audit_event', 'proposal'].map((t) => [t, w.count(t)]))

describe('masa meta', () => {
  it('konumsal ve adlandırılmış biçimi okur; tür kitaba göre ya da metadan', () => {
    expect(parseMasa('x <!-- masa: taslak;F2;spec --> y')).toEqual({ durum: 'taslak', faz: 'F2', tur: 'spec' })
    expect(parseMasa('<!-- masa: durum=eskidi; faz=F3 -->')).toEqual({ durum: 'eskidi', faz: 'F3' })
    expect(parseMasa('meta yok')).toEqual({})
    expect(kindOfPage('Belgeler', { tur: 'karar' })).toBe('decision')
    expect(kindOfPage("Spec'ler", {})).toBe('spec')
    expect(kindOfPage('İsterler', {})).toBe('requirement')
    expect(kindOfPage('Çalışma Düzeni', {})).toBe('document')
  })
})

describe('BookStack genişletilmiş aktarım', () => {
  it('spec, karar, belge, beklenen eşlenir; İMZALIYORUM düz yorum kalır, imza oluşmaz', async () => {
    w = await b3Env()
    await w.project('SR')
    const r = await run()
    expect(r.specs).toEqual({ created: 2, unchanged: 0, conflict: 0 })
    expect(r.decisions).toEqual({ created: 2, unchanged: 0 })
    // İsterler → requirement, Raporlar → report (belge olarak aktarılmaz)
    expect(r.requirements).toEqual({ created: 1, unchanged: 0 })
    expect(r.reports).toEqual({ created: 1, unchanged: 0 })
    expect(r.documents.created).toBe(2) // Kurulum, Eski kurulum
    expect(w.env.db.prepare('SELECT key, title, status, requested_by FROM requirement').all()).toEqual([{ key: 'SR-R1', title: 'Raporlama ister', status: 'new', requested_by: 'system:import-bookstack' }])
    expect(w.env.db.prepare('SELECT key, title, status, body FROM report').all()).toEqual([{ key: 'SR-RP1', title: 'Haftalık rapor', status: 'read', body: 'rapor' }])

    // spec: anahtar kaynaktaki numarayı korur, taslak, imza yok, güncel sürüm 1, faz bağlanır
    const sp = w.env.db.prepare("SELECT s.key, s.title, s.status, s.current_version, s.created_by, p.key AS phase FROM spec s LEFT JOIN phase p ON p.id = s.phase_id WHERE s.key = 'spec-0007'").get()
    expect(sp).toEqual({ key: 'spec-0007', title: 'Kapı sertleştirme', status: 'draft', current_version: 1, created_by: 'system:import-bookstack', phase: 'SR-F1' })
    expect(w.count('signature')).toBe(0)
    const specId = (w.env.db.prepare("SELECT id FROM spec WHERE key = 'spec-0007'").get() as { id: string }).id
    expect(w.env.db.prepare('SELECT author, text FROM comment WHERE record_id = ? ORDER BY at, id').all(specId)).toEqual(
      expect.arrayContaining([{ author: 'bookstack:Göktuğ', text: 'İMZALIYORUM' }, { author: 'bookstack:Ajan', text: 'Okudum' }, { author: 'system:import-bookstack', text: "BookStack'te imzalı görünüyordu; imza taşınmadı, TabTab'ta yeniden imzalanmalı." }]),
    )
    const sv = w.env.db.prepare('SELECT body FROM spec_version WHERE spec_id = ?').get(specId) as { body: string }
    expect(sv.body).toContain('# Kapı')
    expect(sv.body).not.toContain('masa:')
    expect(sv.body).toContain('Etiketler: #güvenlik #öncelik=yüksek')
    // başka spec numarasız: genel sayaçtan, çakışmaz
    expect((w.env.db.prepare("SELECT key FROM spec WHERE title = 'Başka spec'").get() as { key: string }).key).toMatch(/^spec-\d{4}$/)

    // karar: ADR-4 → SR-D4, "Durum: Kabul" → accepted; diğeri önerilen
    expect(w.env.db.prepare("SELECT key, title, status FROM decision ORDER BY key").all()).toEqual([
      { key: 'SR-D4', title: 'SQLite seçildi', status: 'accepted' },
      { key: 'SR-D5', title: 'Kuyruk kararı', status: 'proposed' },
    ])
    // beklenen: meta durum yapıldı → done, faz bağlı
    expect(w.env.db.prepare("SELECT status, phase_id IS NOT NULL AS ph FROM expectation WHERE key = 'SR-B1'").get()).toEqual({ status: 'done', ph: 1 })
    // eskidi → arşiv
    expect(r.archived).toBe(1)
    expect(w.env.db.prepare("SELECT archived_at IS NOT NULL AS a FROM document WHERE source_path = 'bookstack:page:342'").get()).toEqual({ a: 1 })
    expect(w.env.db.prepare("SELECT archived_at FROM document WHERE source_path = 'bookstack:page:341'").get()).toEqual({ archived_at: null })
    // denetim: via=cli, yük via=import
    const a = w.env.auditRows("action = 'importBookStack'")
    expect(a.map((x) => [x.actor_kind, x.via])).toEqual([['system', 'cli']])
    expect(JSON.parse(a[0]!.payload_json as string)).toMatchObject({ via: 'import', source: 'bookstack' })
  })

  it('revizyonlar belge sürümü olur (tekilleştirilmiş, zamanlı), etiket gövdeye, görsel/ek dosya deposuna; yasak tür reddedilir', async () => {
    w = await b3Env()
    await w.project('SR')
    const r = await run()
    const doc = w.env.db.prepare("SELECT id, current_version, synced_version, sync_state FROM document WHERE source_path = 'bookstack:page:341'").get() as { id: string; current_version: number; synced_version: number; sync_state: string }
    // 3 revizyon (2. ve 3. aynı) → ilk, ikinci + son hâl (şema/etiket farklı olduğundan ayrı)
    expect(doc).toMatchObject({ current_version: 3, synced_version: 3, sync_state: 'clean' })
    const vs = w.env.db.prepare('SELECT n, author, source, created_at, body FROM document_version WHERE document_id = ? ORDER BY n').all(doc.id) as Array<{ n: number; author: string; source: string; created_at: string; body: string }>
    expect(vs.map((v) => [v.n, v.author, v.source, v.created_at])).toEqual([
      [1, 'bookstack:Göktuğ', 'import', '2026-10-01T10:00:00.000Z'],
      [2, 'bookstack:Ajan', 'import', '2026-10-05T10:00:00.000Z'],
      [3, 'system:import-bookstack', 'import', expect.any(String)],
    ])
    expect(r.revisions.added).toBe(2)
    // son hâl: görsel adresi dosya deposuna, ekler listesi, etiket satırı
    const last = vs[2]!.body
    expect(last).toMatch(/!\[şema\]\(\/api\/v1\/files\/[0-9a-f]{64}\)/)
    expect(last).not.toContain('/uploads/images')
    expect(last).toContain('## Ekler')
    expect(last).toMatch(/\[kilavuz\.pdf\]\(\/api\/v1\/files\/[0-9a-f]{64}\)/)
    expect(last).toContain('[Dış bağlantı](https://example.com/x)')
    expect(last).toContain('Etiketler: #kurulum')
    expect(last).not.toContain('virus')
    // dosyalar: png + pdf; exe reddedildi (uyarı)
    expect(r.files).toEqual({ created: 2, reused: 0, failed: 1 })
    expect(w.env.db.prepare('SELECT name, mime, kind, project_id IS NOT NULL AS p FROM file ORDER BY name').all()).toEqual([
      { name: 'kilavuz.pdf', mime: 'application/pdf', kind: 'attachment', p: 1 },
      { name: 'sema.png', mime: 'image/png', kind: 'attachment', p: 1 },
    ])
    expect(r.warnings.some((x) => x.includes('virus.exe') && x.includes('reddedildi'))).toBe(true)
    // dosya HTTP ile okunur
    const sha = /files\/([0-9a-f]{64})\)/.exec(last)![1]!
    expect((await w.ceo('GET', `/files/${sha}`)).statusCode).toBe(200)
  })

  it('İKİNCİ ÇALIŞTIRMA yazmaz: tablolar aynı; kaynak değişirse spec ezilmez (uyarı), belge CEO düzeltmesini korur', async () => {
    w = await b3Env()
    await w.project('SR')
    await run()
    const before = tables()
    const r2 = await run()
    expect(tables()).toEqual(before)
    expect(r2.specs).toEqual({ created: 0, unchanged: 2, conflict: 0 })
    expect(r2.decisions).toEqual({ created: 0, unchanged: 2 })
    expect(r2.requirements).toEqual({ created: 0, unchanged: 1 })
    expect(r2.reports).toEqual({ created: 0, unchanged: 1 })
    expect(w.count('requirement')).toBe(1)
    expect(w.count('report')).toBe(1)
    expect(r2.files).toMatchObject({ created: 0, reused: 2 })
    expect(r2.documents.created + r2.documents.updated + r2.documents.conflict).toBe(0)
    // spec kaynağı değişir: spec dokunulmaz
    const r3 = await run(dump({ specBody: '# Kapı\n\nDEĞİŞTİ' }))
    expect(r3.specs.conflict).toBe(1)
    expect(r3.warnings.join('\n')).toContain('spec BookStack\'te değişmiş')
    expect(tables()).toEqual(before)
    expect((w.env.db.prepare('SELECT body FROM spec_version WHERE spec_id = (SELECT id FROM spec WHERE key = ?)').get('spec-0007') as { body: string }).body).not.toContain('DEĞİŞTİ')
  })

  it('mevcut davranış korunur: Sorular S-n açık, Cevaplananlar cevaplı, Beklenenler B-n', async () => {
    w = await b3Env()
    await w.project('SR')
    const d = dump()
    d.shelves[0]!.books.push(
      { id: 40, name: 'Sorular', pages: [{ id: 401, name: 'S-1 · Açık soru', markdown: 'ne?', comments: [] }] },
      { id: 41, name: 'Cevaplananlar', pages: [{ id: 402, name: 'S-2 · Kapanmış', markdown: 'ne?', comments: [{ id: 4021, author: 'Göktuğ', text: 'şu' }] }] },
    )
    const r = await asSystem(() => w.env.services.importer.importAsync(d, { projectMap: { 'Atlas Stok': 'SR' }, ceoName: 'Göktuğ' }))
    expect(r.questions).toEqual({ created: 2, answered: 1, unchanged: 0 })
    expect(w.env.db.prepare("SELECT key, status FROM question ORDER BY key").all()).toEqual([{ key: 'SR-S1', status: 'open' }, { key: 'SR-S2', status: 'answered' }])
  })
})

describe('import-verify (BookStack)', () => {
  it('aktarım sonrası eşit; kayıt silinirse ve cevaplı soru açık kalırsa uyuşmazlık', async () => {
    w = await b3Env()
    await w.project('SR')
    const d = dump()
    d.shelves[0]!.books.push({ id: 41, name: 'Cevaplananlar', pages: [{ id: 402, name: 'S-2 · Kapanmış', markdown: 'ne?', comments: [{ id: 4021, author: 'Göktuğ', text: 'şu' }] }] })
    await asSystem(() => w.env.services.importer.importAsync(d, { projectMap: { 'Atlas Stok': 'SR' }, ceoName: 'Göktuğ' }))
    const ok = await verifyBookStack(asyncOf(w.env.db), d)
    expect(ok.mismatches).toEqual([])
    expect(ok.ok).toBe(true)
    expect(ok.checks.find((c) => c.name === 'spec')).toEqual({ name: 'spec', expected: 2, actual: 2, ok: true })
    w.env.db.prepare("DELETE FROM import_map WHERE source = 'bookstack:page' AND source_id = '311'").run()
    const bad = await verifyBookStack(asyncOf(w.env.db), d)
    expect(bad.ok).toBe(false)
    expect(bad.checks.find((c) => c.name === 'decision')).toMatchObject({ expected: 2, actual: 1, ok: false })
    expect(bad.mismatches[0]).toContain('decision yok')
  })
})

describe('BookStack --fetch (sahte API)', () => {
  it('etiket, görsel ve ek sayfa ayrıntısından gelir; yalnız verilen fetch kullanılır', async () => {
    const seen: string[] = []
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } })
    const fake = (async (input: RequestInfo | URL) => {
      const u = new URL(String(input))
      seen.push(u.pathname)
      const p = u.pathname
      if (p === '/api/shelves') return json({ data: [{ id: 1, name: 'Atlas Stok' }] })
      if (p === '/api/shelves/1') return json({ books: [{ id: 10, name: 'Belgeler' }] })
      if (p === '/api/books/10') return json({ contents: [{ id: 100, type: 'page' }] })
      if (p === '/api/pages/100') return json({ id: 100, name: 'Kurulum', markdown: 'x ![g](/uploads/images/gallery/g.png)', tags: [{ name: 'a', value: 'b' }] })
      if (p === '/api/comments') return json({ data: [] })
      if (p === '/api/attachments') return json({ data: [{ id: 7, name: 'k.pdf' }] })
      if (p === '/api/attachments/7') return json({ id: 7, name: 'k.pdf', external: false, content: Buffer.from('PDF').toString('base64') })
      if (p === '/uploads/images/gallery/g.png') return new Response(PNG, { status: 200 })
      return new Response('yok', { status: 404 })
    }) as typeof fetch
    const got = await fetchBookStackDump({ baseUrl: 'https://bs.invalid', tokenId: 'a', tokenSecret: 'b', fetchFn: fake })
    const page = got.shelves[0]!.books[0]!.pages[0]!
    expect(page.tags).toEqual([{ name: 'a', value: 'b' }])
    expect(page.images).toMatchObject([{ name: 'g.png', url: '/uploads/images/gallery/g.png' }])
    expect(page.images![0]!.data_base64).toBe(png)
    expect(page.attachments).toEqual([{ id: 7, name: 'k.pdf', data_base64: Buffer.from('PDF').toString('base64') }])
    expect(seen.every((x) => x.startsWith('/api/') || x.startsWith('/uploads/'))).toBe(true)
  })
})

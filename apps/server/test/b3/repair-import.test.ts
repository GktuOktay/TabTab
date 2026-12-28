import { asSystem } from '../helpers.js'
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { body, etagOf, type B3Env } from './env.js'
import { b3Env } from './env.js'
import type { BsDump } from '../../src/import/bookstack.js'
import { decisionVerdict, deriveDecisionTitle, externalSignature, isReviewPage, reviewedSpecNo } from '../../src/import/classify.js'

// ADR-0009: ilk BookStack aktarımının hatalarını yerinde onaran `repair-import` + düzeltilmiş aktarıcı.
void body
void etagOf
let w: B3Env
afterEach(async () => w?.close())

const sha = (s: string): string => createHash('sha256').update(s).digest('hex')

function dump(): BsDump {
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
              { id: 301, name: 'spec-0007 · Kapı sertleştirme', markdown: '<!-- masa: imzalı;F1;spec -->\n# Kapı\n\nİmza sırası.', comments: [{ id: 3011, author: 'Göktuğ', text: 'İMZALIYORUM', created_at: '2026-11-05T10:00:00.000Z' }], updated_at: '2026-11-01T00:00:00.000Z' },
              { id: 302, name: 'spec-0008 · Kuyruk (imzalandı)', markdown: 'Kuyruk gövdesi', comments: [], updated_at: '2026-10-10T08:00:00.000Z' },
              { id: 303, name: 'spec-0009 · Rapor sistemi imzalanabilir', markdown: 'Rapor gövdesi', comments: [] },
              { id: 304, name: 'spec-0010 · Düz spec', markdown: 'Düz gövde', tags: [{ name: 'öncelik', value: 'yüksek' }], comments: [] },
              { id: 305, name: 'spec-0007 eleştirisi R1', markdown: '# Eleştiri\n\nBulgu var.', comments: [{ id: 3051, author: 'Ajan', text: 'Not düştüm', created_at: '2026-11-06T10:00:00.000Z' }] },
              { id: 306, name: 'Kapasite görüşü', markdown: 'spec-0008 için kapasite yeterli.', comments: [] },
              { id: 307, name: 'Sapma kaydı', markdown: 'Plandan sapıldı.', comments: [] },
            ],
          },
          {
            id: 31,
            name: 'Kararlar',
            pages: [
              { id: 311, name: 'Karar Kaydı', markdown: '## Kuyruk için SQLite seçildi\n\nGerekçe: tek yazıcı yeterli.', comments: [], updated_at: '2026-10-20T09:00:00.000Z' },
              { id: 312, name: 'ADR-5 · Önbellek', markdown: 'Bellek içi önbellek.', comments: [] },
              { id: 313, name: 'Taslak karar', markdown: '<!-- masa: öneri;F1;karar -->\nHenüz tartışılıyor.', comments: [] },
              { id: 314, name: 'Karar Kaydı', markdown: '**Durum:** Reddedildi\n\nBu yol seçilmedi.', comments: [] },
            ],
          },
        ],
      },
    ],
  }
}

const import1 = async (d: BsDump = dump()) => asSystem(() => w.env.services.importer.importAsync(d, { projectMap: { 'Atlas Stok': 'SR' } }))
const repair = (d: BsDump = dump()) => asSystem(() => w.env.services.importRepair.repairBookStack(d))
const q = <T = Record<string, unknown>>(sql: string, ...a: unknown[]): T[] => w.env.db.prepare(sql).all(...a) as T[]
const one = <T = Record<string, unknown>>(sql: string, ...a: unknown[]): T => w.env.db.prepare(sql).get(...a) as T

/** İlk (hatalı) aktarımı taklit eder: düzeltilmiş aktarıcının çıktısını eski davranışa geri çevirir. */
function legacyize(d: BsDump): void {
  const db = w.env.db
  db.prepare('UPDATE spec SET external_status = NULL, external_source = NULL, external_at = NULL').run()
  // karar: hepsi "önerildi", özgün başlık geri
  db.prepare("UPDATE decision SET status = 'proposed', decided_source = NULL, decided_at = NULL, title = COALESCE(original_title, title), original_title = NULL").run()
  // inceleme sayfaları spec olarak gelmişti
  let i = 90
  for (const page of d.shelves[0]!.books[0]!.pages) {
    const m = one<{ record_type: string; record_id: string } | undefined>("SELECT record_type, record_id FROM import_map WHERE source = 'bookstack:page' AND source_id = ?", String(page.id))
    if (!m || m.record_type !== 'report') continue
    const rp = one<{ id: string; project_id: string; title: string; body: string; created_at: string }>('SELECT * FROM report WHERE id = ?', m.record_id)
    const id = `sp-legacy-${i}`
    const body = rp.body.replace(/^> İlgili spec:.*\n\n/, '').replace(/\n\n## BookStack yorumları[\s\S]*$/, '')
    db.prepare('DELETE FROM record_link WHERE from_id = ?').run(rp.id)
    db.prepare('DELETE FROM report WHERE id = ?').run(rp.id)
    db.prepare("INSERT INTO spec (id, key, project_id, phase_id, title, status, visibility, created_at, updated_at, version, archived_at, created_by, lane, current_version, version_label, decision_id, author) VALUES (?, ?, ?, NULL, ?, 'draft', 'internal', ?, ?, 1, NULL, 'system:import-bookstack', 2, 1, '0.1', NULL, 'system:import-bookstack')").run(id, `spec-00${i}`, rp.project_id, rp.title, rp.created_at, rp.created_at)
    db.prepare("INSERT INTO spec_version (spec_id, n, label, body, body_hash, summary, author, author_token_id, created_at) VALUES (?, 1, '0.1', ?, ?, 'BookStack aktarımı', 'system:import-bookstack', NULL, ?)").run(id, body, sha(body), rp.created_at)
    db.prepare("UPDATE import_map SET record_type = 'spec', record_id = ? WHERE source = 'bookstack:page' AND source_id = ?").run(id, String(page.id))
    i++
  }
}

describe('sınıflandırma kuralları', () => {
  it('inceleme sayfaları, imza işareti, karar durumu ve başlık türetme', () => {
    for (const n of ['Spec eleştirisi R2', 'Kapasite görüşü', 'Kurul görüşü', 'AppSec incelemesi', 'AppSec delta', 'Paket (ön) taraması', 'scout', 'Uygulama notu', 'Sapma kaydı']) expect(isReviewPage(n), n).toBe(true)
    for (const n of ['spec-0007 · Kapı sertleştirme', 'Kuyruk tasarımı', 'Rapor sistemi']) expect(isReviewPage(n), n).toBe(false)
    expect(reviewedSpecNo('spec-0012 eleştirisi R3', '')).toBe(12)
    expect(reviewedSpecNo('Kapasite görüşü', 'Bu, spec-0008 için')).toBe(8)
    expect(reviewedSpecNo('Sapma kaydı', 'yok')).toBeNull()
    expect(externalSignature({ id: 1, name: 'x (imzalandı)' }, {})?.status).toBe('signed')
    expect(externalSignature({ id: 1, name: 'x imzalanabilir' }, {})?.status).toBe('signable')
    expect(externalSignature({ id: 1, name: 'x', tags: [{ name: 'durum', value: 'imzalı' }] }, {})?.status).toBe('signed')
    expect(externalSignature({ id: 1, name: 'x' }, { durum: 'taslak' })).toBeNull()
    expect(externalSignature({ id: 1, name: 'x', comments: [{ id: 1, author: 'Ajan', text: 'İMZALIYORUM' }] }, {}, { ceoName: 'Göktuğ' })).toBeNull()
    const pg = { id: 1, name: 'x', markdown: '' }
    expect(decisionVerdict(pg, {}, 'gövde')).toBe('accepted')
    expect(decisionVerdict(pg, { durum: 'öneri' }, 'gövde')).toBe('proposed')
    expect(decisionVerdict(pg, {}, '**Durum:** Reddedildi')).toBe('other')
    expect(deriveDecisionTitle('Karar Kaydı', '## Bağlam\n\n# Redis yerine SQLite\n\nx')).toBe('Redis yerine SQLite')
    expect(deriveDecisionTitle('Karar Kaydı', '**Durum:** Kabul\n\nİlk iş SQLite seçilir. İkinci cümle.')).toBe('İlk iş SQLite seçilir')
    expect(deriveDecisionTitle('SQLite seçildi', '# Başka')).toBeNull()
  })
})

describe('düzeltilmiş aktarıcı (yeni aktarım)', () => {
  it('imzalı işaret (imza yok), inceleme → rapor + bağ, karar accepted + türetilmiş başlık', async () => {
    w = await b3Env()
    await w.project('SR')
    const r = await import1()
    expect(r.specs.created).toBe(4)
    expect(r.externalSigned).toBe(3)
    expect(r.reports.created).toBe(3)
    expect(w.count('signature')).toBe(0)
    expect(q('SELECT key, status, external_status, external_source, external_at FROM spec ORDER BY key')).toEqual([
      { key: 'spec-0007', status: 'draft', external_status: 'signed', external_source: 'bookstack', external_at: '2026-11-05T10:00:00.000Z' },
      { key: 'spec-0008', status: 'draft', external_status: 'signed', external_source: 'bookstack', external_at: '2026-10-10T08:00:00.000Z' },
      { key: 'spec-0009', status: 'draft', external_status: 'signable', external_source: 'bookstack', external_at: null },
      { key: 'spec-0010', status: 'draft', external_status: null, external_source: null, external_at: null },
    ])
    const reps = q<{ title: string; body: string }>('SELECT title, body FROM report ORDER BY key')
    expect(reps.map((x) => x.title)).toEqual(['spec-0007 eleştirisi R1', 'Kapasite görüşü', 'Sapma kaydı'])
    expect(reps[0]!.body).toContain('İlgili spec: spec-0007')
    expect(reps[0]!.body).toContain('Not düştüm')
    expect(reps[1]!.body).toContain('İlgili spec: spec-0008')
    expect(reps[2]!.body).not.toContain('İlgili spec')
    expect(r.warnings.some((x) => x.includes('Sapma kaydı'))).toBe(true)
    expect(q("SELECT to_id FROM record_link WHERE kind = 'reviews' AND from_type = 'report'")).toHaveLength(2)
    expect(q('SELECT key, title, status, decided_source, decided_at, original_title FROM decision ORDER BY key').map((x) => [x.title, x.status, x.decided_source, x.original_title])).toEqual([
      ['Kuyruk için SQLite seçildi', 'accepted', 'bookstack', 'Karar Kaydı'],
      ['Önbellek', 'accepted', 'bookstack', null],
      ['Taslak karar', 'proposed', null, null],
      ['Bu yol seçilmedi', 'proposed', null, 'Karar Kaydı'],
    ])
    expect(one<{ decided_at: string }>("SELECT decided_at FROM decision WHERE title = 'Kuyruk için SQLite seçildi'").decided_at).toBe('2026-10-20T09:00:00.000Z')
  })
})

describe('repair-import', () => {
  it('hatalı aktarımı yerinde onarır: imza işareti, rapora taşıma + yönlendirme, karar durumu/başlığı; denetim system:import-repair', async () => {
    w = await b3Env()
    await w.project('SR')
    await import1()
    legacyize(dump())
    const auditBefore = w.count('audit_event')
    expect(w.count('spec')).toBe(7)
    expect(w.count('report')).toBe(0)

    const r = await repair()
    expect(r.externalSigned).toEqual({ changed: 3, already: 0, skipped: 0 })
    expect(r.reviewsMoved).toEqual({ changed: 3, already: 0, skipped: 0, linked: 2, unlinked: 1 })
    expect(r.decisionsAccepted).toMatchObject({ changed: 2, keptProposed: 1, skipped: 0 })
    expect(r.decisionTitles).toEqual({ changed: 2, already: 2, skipped: 0 })

    // imza YOK, durum aynı; yalnız işaret
    expect(w.count('signature')).toBe(0)
    expect(q("SELECT key, status, external_status FROM spec WHERE archived_at IS NULL ORDER BY key")).toEqual([
      { key: 'spec-0007', status: 'draft', external_status: 'signed' },
      { key: 'spec-0008', status: 'draft', external_status: 'signed' },
      { key: 'spec-0009', status: 'draft', external_status: 'signable' },
      { key: 'spec-0010', status: 'draft', external_status: null },
    ])
    // taşınanlar: arşiv, rapor, yönlendirme, bağ, import_map
    expect(w.count('spec', 'archived_at IS NOT NULL')).toBe(3)
    const reps = q<{ id: string; key: string; title: string; body: string; created_by: string }>('SELECT * FROM report ORDER BY key')
    expect(reps.map((x) => [x.key, x.title, x.created_by])).toEqual([
      [expect.stringMatching(/^SR-RP\d+$/), 'spec-0007 eleştirisi R1', 'system:import-repair'],
      [expect.stringMatching(/^SR-RP\d+$/), 'Kapasite görüşü', 'system:import-repair'],
      [expect.stringMatching(/^SR-RP\d+$/), 'Sapma kaydı', 'system:import-repair'],
    ])
    expect(reps[0]!.body).toContain('İlgili spec: spec-0007')
    expect(reps[0]!.body).toContain('Not düştüm')
    expect(q('SELECT from_key, to_key FROM record_redirect ORDER BY to_key')).toHaveLength(3)
    expect(q("SELECT record_type FROM import_map WHERE source = 'bookstack:page' AND source_id = '305'")).toEqual([{ record_type: 'report' }])
    // eski spec adresi 404 vermez: movedTo döner
    const got = await w.ceo('GET', '/specs/spec-0090')
    expect(got.statusCode).toBe(200)
    expect(body<{ movedTo: { type: string; key: string } | null }>(got).movedTo).toMatchObject({ type: 'report', key: reps[0]!.key })
    const sp = body<{ status: string; signature: unknown; externalSigned: { status: string; source: string; at: string } | null; movedTo: unknown }>(await w.ceo('GET', '/specs/spec-0007'))
    expect(sp).toMatchObject({ status: 'draft', signature: null, externalSigned: { status: 'signed', source: 'bookstack' }, movedTo: null })
    // rapora taşınan spec listede görünmez
    const listed = body<{ items: Array<{ key: string }> }>(await w.ceo('GET', '/specs?limit=200')).items.map((x) => x.key)
    expect(listed).not.toContain('spec-0090')
    expect(listed).toContain('spec-0007')
    // İmza bekleyen listesinde dış-imzalı spec yok
    const waiting = body<{ items: unknown[] }>(await w.ceo('GET', '/specs?f.status=awaiting_signature'))
    expect(waiting.items).toHaveLength(0)
    // karar
    expect(q('SELECT title, status, decided_source, original_title FROM decision ORDER BY key').map((x) => [x.title, x.status, x.decided_source, x.original_title])).toEqual([
      ['Kuyruk için SQLite seçildi', 'accepted', 'bookstack', 'Karar Kaydı'],
      ['Önbellek', 'accepted', 'bookstack', null],
      ['Taslak karar', 'proposed', null, null],
      ['Bu yol seçilmedi', 'proposed', null, 'Karar Kaydı'],
    ])
    // denetim: yalnız system:import-repair, değişen kayıt başına
    const rows = w.env.auditRows("action LIKE 'importRepair%'")
    expect(rows.length).toBe(w.count('audit_event') - auditBefore)
    expect(new Set(rows.map((x) => x.actor_id))).toEqual(new Set(['system:import-repair']))
    expect(rows.length).toBeGreaterThanOrEqual(3 + 3 * 2 + 3)
  })

  it('idempotent: ikinci çalıştırma hiçbir şey yazmaz', async () => {
    w = await b3Env()
    await w.project('SR')
    await import1()
    legacyize(dump())
    await repair()
    const snap = { audit: w.count('audit_event'), spec: w.count('spec'), report: w.count('report'), decision: w.count('decision'), v: q('SELECT id, version FROM decision ORDER BY id') }
    const r2 = await repair()
    expect(r2.externalSigned.changed + r2.reviewsMoved.changed + r2.decisionsAccepted.changed + r2.decisionTitles.changed).toBe(0)
    expect(r2.externalSigned.already).toBe(3)
    expect(r2.reviewsMoved.already).toBe(3)
    expect({ audit: w.count('audit_event'), spec: w.count('spec'), report: w.count('report'), decision: w.count('decision'), v: q('SELECT id, version FROM decision ORDER BY id') }).toEqual(snap)
  })

  it('aktarımdan sonra düzenlenmiş kayıtlara dokunmaz ve raporlar', async () => {
    w = await b3Env()
    await w.project('SR')
    await import1()
    legacyize(dump())
    // insan/ajan düzenlemeleri: spec 0007 (sürüm 2), inceleme spec'i 1 (insan yorumu), karar "Önbellek" (sürüm 2), "Karar Kaydı" kararı (sürüm 2)
    w.env.db.prepare("UPDATE spec SET version = 2, updated_at = '2026-12-01T00:00:00.000Z' WHERE key = 'spec-0007'").run()
    const rv = one<{ id: string }>("SELECT id FROM spec WHERE key = 'spec-0090'")
    w.env.db.prepare("INSERT INTO comment (id, record_type, record_id, author, text, at, visibility) VALUES ('cm-human', 'spec', ?, 'ceo', 'bunu ben okudum', '2026-12-01T00:00:00.000Z', 'internal')").run(rv.id)
    w.env.db.prepare("UPDATE decision SET version = 2, updated_at = '2026-12-01T00:00:00.000Z' WHERE title = 'Önbellek'").run()
    w.env.db.prepare("UPDATE decision SET version = 2, updated_at = '2026-12-01T00:00:00.000Z' WHERE title = 'Karar Kaydı'").run()

    const r = await repair()
    expect(r.externalSigned).toMatchObject({ changed: 2, skipped: 1 })
    expect(r.reviewsMoved).toMatchObject({ changed: 2, skipped: 1 })
    expect(r.decisionsAccepted.skipped).toBeGreaterThanOrEqual(2)
    expect(one<{ external_status: string | null; version: number }>("SELECT external_status, version FROM spec WHERE key = 'spec-0007'")).toEqual({ external_status: null, version: 2 })
    expect(one<{ archived_at: string | null }>("SELECT archived_at FROM spec WHERE key = 'spec-0090'")).toEqual({ archived_at: null })
    expect(one<{ status: string }>("SELECT status FROM decision WHERE title = 'Önbellek'")).toEqual({ status: 'proposed' })
    expect(r.warnings.filter((x) => x.includes('değişmiş')).length).toBeGreaterThanOrEqual(3)
  })
})

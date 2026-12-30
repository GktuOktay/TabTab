import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_MIGRATIONS_DIR, loadMigrationBundle, migrate, migrationState } from '../../src/db/migrate.js'
import { tempDb } from '../db/testdb.js'

// KA-B3-9: 0200/0201 temiz DB'de ve B1 verili DB'de uygulanır; tetikleyici listesi beklenenle eşit; mevcut kayıtlar FTS'e doldurulur.
const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

const NOW = '2026-11-18T10:00:00.000Z'

describe('B3 migration', () => {
  it('numara bandı 0200-0299; temiz DB: tüm migration ve tetikleyiciler uygulanır, readyz durumu yeşil', () => {
    const b = loadMigrationBundle()
    const b3 = b.entries.filter((e) => e.idx >= 200 && e.idx <= 299)
    const journalB3 = (JSON.parse(readFileSync(join(DEFAULT_MIGRATIONS_DIR, 'meta', '_journal.json'), 'utf8')) as { entries: Array<{ idx: number; tag: string }> }).entries.filter((e) => e.idx >= 200 && e.idx <= 299).map((e) => e.tag)
    expect(journalB3.length).toBeGreaterThan(0)
    expect(b3.map((e) => e.tag)).toEqual(journalB3)
    expect(b3.every((e) => e.idx >= 200 && e.idx <= 299)).toBe(true)
    const t = tempDb()
    cleanups.push(t.cleanup)
    expect(migrationState(t.db)).toMatchObject({ upToDate: true, triggersOk: true })
    const names = (t.db.prepare("SELECT name FROM sqlite_master WHERE type='trigger'").all() as Array<{ name: string }>).map((r) => r.name)
    for (const n of ['document_version_immutable_update', 'document_version_immutable_delete', 'diagram_version_immutable_update', 'diagram_version_immutable_delete', 'search_issue_ai', 'search_question_au', 'search_decision_ai', 'search_spec_vi', 'search_document_vi', 'search_document_tu', 'search_diagram_vi', 'search_diagram_tu']) expect(names).toContain(n)
    // ikinci uygulama: değişiklik yok
    expect(migrate(t.db).applied).toEqual([])
  })

  it('B1 verili DB yükseltilir: mevcut iş, soru, karar ve spec FTS dizinine doldurulur (ı/İ katlanır)', () => {
    // 0004'te duran bir veritabanı: journal'ı 0004'te kes.
    const src = mkdtempSync(join(tmpdir(), 'tabtab-mig-'))
    cleanups.push(() => rmSync(src, { recursive: true, force: true }))
    cpSync(DEFAULT_MIGRATIONS_DIR, src, { recursive: true })
    const j = JSON.parse(readFileSync(join(src, 'meta', '_journal.json'), 'utf8')) as { entries: Array<{ idx: number }> }
    writeFileSync(join(src, 'meta', '_journal.json'), JSON.stringify({ ...j, entries: j.entries.filter((e) => e.idx < 100) }))
    // eski triggers.sql: B3 tetikleyicileri henüz yok
    const trig = readFileSync(join(src, 'triggers.sql'), 'utf8')
    // Eski sürümün başlatma tetikleyicileri sonraki migration'ların sütunlarını bilmez.
    writeFileSync(join(src, 'triggers.sql'), trig.slice(0, trig.indexOf('-- TR-B3-1')).replace(/CREATE TRIGGER f1_issue_start_guard[\s\S]*?END;\n/g, ''))

    const t = tempDb({ migrated: false })
    cleanups.push(t.cleanup)
    const { db } = t
    expect(migrate(db, { dir: src }).applied).toHaveLength(5)

    db.pragma('foreign_keys = OFF')
    db.prepare('INSERT INTO project (id, code, title, start_date, target_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('P1', 'SR', 'Proje', '2026-01-01', '2026-12-31', NOW, NOW)
    db.prepare("INSERT INTO issue_state (id, project_id, slug, name, color, position) VALUES ('ST1', 'P1', 'backlog', 'Backlog', '#000', 0)").run()
    db.prepare("INSERT INTO issue (id, key, project_id, title, status, created_at, updated_at, created_by, sequence, body, state_id) VALUES ('I1', 'SR-1', 'P1', 'Kullanıcı girişi', 'backlog', ?, ?, 'ceo', 1, 'şifre sıfırlama akışı', 'ST1')").run(NOW, NOW)
    db.prepare("INSERT INTO question (id, key, project_id, title, created_at, updated_at, created_by, body, asked_by) VALUES ('Q1', 'SR-S1', 'P1', 'Hangi veritabanı?', ?, ?, 'ceo', 'sqlite mı', 'ceo')").run(NOW, NOW)
    db.prepare("INSERT INTO decision (id, key, project_id, title, created_at, updated_at, created_by, context) VALUES ('D1', 'SR-D1', 'P1', 'SQLite seçildi', ?, ?, 'ceo', 'tek yazıcı yeter')").run(NOW, NOW)
    db.prepare("INSERT INTO spec (id, key, project_id, title, created_at, updated_at, created_by, lane, current_version, author) VALUES ('S1', 'spec-0001', 'P1', 'Giriş spec', ?, ?, 'ceo', 2, 2, 'ceo')").run(NOW, NOW)
    db.prepare("INSERT INTO spec_version (spec_id, n, label, body, body_hash, author, created_at) VALUES ('S1', 1, '0.1', 'eski gövde', 'h1', 'ceo', ?)").run(NOW)
    db.prepare("INSERT INTO spec_version (spec_id, n, label, body, body_hash, author, created_at) VALUES ('S1', 2, '0.2', 'güncel gövde zebrakuyruk', 'h2', 'ceo', ?)").run(NOW)
    db.pragma('foreign_keys = ON')

    const r = migrate(db)
    // Beklenen liste günlükten türetilir (paralel numara bantları eklense de test değişmez).
    const journalTags = (JSON.parse(readFileSync(join(DEFAULT_MIGRATIONS_DIR, 'meta', '_journal.json'), 'utf8')) as { entries: Array<{ tag: string }> }).entries.map((e) => e.tag)
    expect(r.applied).toEqual(journalTags.filter((t) => Number(t.slice(0, 4)) >= 100)) // 0000-0004 önceden uygulanmış
    const find = (q: string) =>
      (db.prepare("SELECT d.type, d.record_id FROM search_fts JOIN search_doc d ON d.id = search_fts.rowid WHERE search_fts MATCH ? ORDER BY d.type").all(q) as Array<{ type: string; record_id: string }>).map((x) => `${x.type}:${x.record_id}`)
    expect(find('"kullanici"*')).toEqual(['issue:I1']) // ı -> i katlanmış
    expect(find('"sifirlama"')).toEqual(['issue:I1'])
    expect(find('"veritabani"')).toEqual(['question:Q1'])
    expect(find('"sqlite"')).toEqual(['decision:D1', 'question:Q1'])
    expect(find('"tek" "yazici"')).toEqual(['decision:D1'])
    expect(find('"zebrakuyruk"')).toEqual(['spec:S1']) // yalnız güncel sürüm
    expect(find('"eski"')).toEqual([])
    expect((db.prepare('SELECT COUNT(*) c FROM search_doc').get() as { c: number }).c).toBe(4)
    // yükseltmeden sonra tetikleyiciler çalışır
    db.prepare("UPDATE issue SET title = 'Yeni başlık' WHERE id = 'I1'").run()
    expect(find('"kullanici"')).toEqual([])
    expect(find('"yeni"')).toEqual(['issue:I1'])
    // project.logo_sha eklendi, varsayılan NULL
    expect(db.prepare('SELECT logo_sha FROM project WHERE id = ?').get('P1')).toEqual({ logo_sha: null })
  })

  it('0900: mevcut sohbet mesajı ve diyagram iğnesi FTS dizinine doldurulur; sonrasında tetikleyiciler çalışır', () => {
    const src = mkdtempSync(join(tmpdir(), 'tabtab-mig-'))
    cleanups.push(() => rmSync(src, { recursive: true, force: true }))
    cpSync(DEFAULT_MIGRATIONS_DIR, src, { recursive: true })
    const j = JSON.parse(readFileSync(join(src, 'meta', '_journal.json'), 'utf8')) as { entries: Array<{ idx: number }> }
    writeFileSync(join(src, 'meta', '_journal.json'), JSON.stringify({ ...j, entries: j.entries.filter((e) => e.idx < 900) }))
    const trig = readFileSync(join(src, 'triggers.sql'), 'utf8')
    writeFileSync(join(src, 'triggers.sql'), trig.slice(0, trig.indexOf('-- TR-S-1')))
    const t = tempDb({ migrated: false })
    cleanups.push(t.cleanup)
    const { db } = t
    migrate(db, { dir: src })
    db.pragma('foreign_keys = OFF')
    db.prepare('INSERT INTO project (id, code, title, start_date, target_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('P1', 'SR', 'Proje', '2026-01-01', '2026-12-31', NOW, NOW)
    db.prepare("INSERT INTO chat_channel (id, kind, project_id, agent_id, created_at) VALUES ('C1', 'project', 'P1', NULL, ?)").run(NOW)
    db.prepare("INSERT INTO chat_message (id, channel_id, author, body, created_at) VALUES ('M1', 'C1', 'ceo', 'Kullanıcı mesajı zebrakuyruk', ?)").run(NOW)
    db.prepare("INSERT INTO question (id, key, project_id, title, created_at, updated_at, created_by, asked_by) VALUES ('Q1', 'SR-S1', 'P1', 'Işıklı soru', ?, ?, 'ceo', 'ceo')").run(NOW, NOW)
    db.prepare("INSERT INTO diagram (id, key, project_id, title, created_at, updated_at, created_by) VALUES ('G1', 'SR-DGM1', 'P1', 'Akış', ?, ?, 'ceo')").run(NOW, NOW)
    db.prepare("INSERT INTO diagram_pin (id, diagram_id, node_id, question_id, \"by\", at) VALUES ('N1', 'G1', 'a', 'Q1', 'ceo', ?)").run(NOW)
    db.pragma('foreign_keys = ON')
    expect(migrate(db).applied).toEqual(j.entries.filter((e) => e.idx >= 900).map((e) => (e as unknown as { tag: string }).tag))
    const find = (q: string) =>
      (db.prepare("SELECT d.type, d.record_id FROM search_fts JOIN search_doc d ON d.id = search_fts.rowid WHERE search_fts MATCH ? ORDER BY d.type").all(q) as Array<{ type: string; record_id: string }>).map((x) => `${x.type}:${x.record_id}`)
    expect(find('"zebrakuyruk"')).toEqual(['chat:M1'])
    expect(find('"kullanici"')).toEqual(['chat:M1'])
    expect(find('"isikli"')).toEqual(['pin:N1', 'question:Q1']) // ı/İ katlandı; iğne soru başlığıyla
    db.prepare("INSERT INTO chat_message (id, channel_id, author, body, created_at) VALUES ('M2', 'C1', 'ceo', 'yenimesaj', ?)").run(NOW)
    expect(find('"yenimesaj"')).toEqual(['chat:M2'])
    db.prepare("UPDATE question SET title = 'Degisti' WHERE id = 'Q1'").run()
    expect(find('"isikli"')).toEqual([])
    expect(find('"degisti"')).toEqual(['pin:N1', 'question:Q1'])
  })

  it('tetikleyiciler: belge/diyagram sürümü değişmez; FK ihlali yok (foreign_key_check boş)', () => {
    const t = tempDb()
    cleanups.push(t.cleanup)
    expect(t.db.pragma('foreign_key_check')).toEqual([])
    const sql = readFileSync(join(DEFAULT_MIGRATIONS_DIR, 'triggers.sql'), 'utf8')
    expect(sql).toContain('document_version_immutable')
    expect(sql).toContain('diagram_version_immutable')
  })
})

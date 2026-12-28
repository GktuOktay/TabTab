import { asSystem } from '../../helpers.js'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { b3Env, type B3Env } from '../../b3/env.js'
import { ACTOR, exportTo, pair, rezip, seed, sha, type Pair } from '../../transfer/fixture.js'
import { ZipReader } from '../../../src/transfer/zip.js'
import { tempDb } from '../testdb.js'
import { checkInsert, sourceSql } from './kit.js'

const NOW = '2026-11-18T10:00:00.000Z'

let w: B3Env | undefined
let p: Pair | undefined
afterEach(async () => {
  await w?.close()
  await p?.close()
  w = p = undefined
})

describe('T6 çakışma biçimleri (spec 0030 AC-2)', () => {
  it.each(['import/plane.ts', 'import/bookstack.ts', 'import/repair.ts'])('%s import_map: tekrar satır eklemez, üç alanı günceller', (file) => {
    const [sql] = sourceSql(file, 'import_map')
    expect(checkInsert(sql!, ['s', '1', 'issue', 'r', 'h']).constant).toEqual([])
    const t = tempDb()
    try {
      const st = t.db.prepare(sql!)
      st.run('s', '1', 'issue', 'r', 'h')
      st.run('s', '1', 'comment', 'r2', 'h2')
      expect(t.db.prepare('SELECT * FROM import_map').all()).toEqual([{ source: 's', source_id: '1', record_type: 'comment', record_id: 'r2', content_hash: 'h2' }])
    } finally {
      t.cleanup()
    }
  })

  it('issue_label, issue_module', () => {
    expect(checkInsert(sourceSql('import/plane.ts', 'issue_label')[0]!, ['i', 'l']).constant).toEqual([])
    expect(checkInsert(sourceSql('import/plane.ts', 'issue_module')[0]!, ['i', 'm']).constant).toEqual([])
  })

  it('issue_relation (iki yön)', () => {
    const sqls = sourceSql('import/plane.ts', 'issue_relation')
    expect(sqls).toHaveLength(2)
    for (const sql of sqls) expect(checkInsert(sql, ['r', 'a', 'b', 'blocks'], [['r', 'a', 'b', 'x'], ['r', 'a', 'a', 'blocks']]).constant).toEqual([])
  })

  it('record_link, record_redirect', () => {
    expect(checkInsert(sourceSql('import/link.ts', 'record_link')[0]!, ['l', 'rp', 'sp', 'by', NOW]).constant).toEqual(['record_link.from_type NOT NULL', 'record_link.to_type NOT NULL', 'record_link.kind NOT NULL'])
    expect(checkInsert(sourceSql('import/link.ts', 'record_redirect')[0]!, ['spec', 's', 'k', 'report', 'r', 'k2', 'by', NOW]).constant).toEqual([])
  })

  it('document_comment: aynı import_ref başka kimlikle de eklenmez', () => {
    const [sql] = sourceSql('import/bookstack.ts', 'document_comment')
    const ok = ['c', 'd', 'a', 'metin', NOW, 'internal', '7']
    expect(checkInsert(sql!, ok, [['c', 'd', 'a', '', NOW, 'internal', '7'], ['c', 'd', 'a', 'metin', NOW, 'x', '7']]).constant).toEqual([])
    const t = tempDb()
    try {
      t.db.pragma('foreign_keys = OFF')
      t.db.prepare(sql!).run(...ok)
      expect(t.db.prepare(sql!).run('c2', ...ok.slice(1)).changes).toBe(0)
    } finally {
      t.cleanup()
    }
  })

  it('system_flag', () => {
    expect(checkInsert(sourceSql('transfer/bundle.ts', 'system_flag')[0]!, ['in_1', NOW]).constant).toEqual(['system_flag.key NOT NULL'])
  })

  it('webauthn_credential (oturum imzası ve passkey)', () => {
    const [session, passkey] = sourceSql('transfer/importer.ts', 'webauthn_credential')
    expect(checkInsert(session!, [Buffer.alloc(0), NOW, NOW]).constant).toEqual(['webauthn_credential.id NOT NULL', 'webauthn_credential.sign_count NOT NULL'])
    expect(checkInsert(passkey!, ['k', Buffer.alloc(1), null, null, 'l', NOW, NOW]).constant).toEqual(['webauthn_credential.sign_count NOT NULL'])
  })

  it('elle düzenlenmiş dökümde NUL ile başlayan yorum atlanır, aktarım durmaz (R-4)', async () => {
    w = await b3Env()
    const dump = { shelves: [{ id: 1, name: 'Atlas Stok', books: [{ id: 2, name: 'Belgeler', pages: [{ id: 3, name: 'Mimari', markdown: 'Gövde', comments: [{ id: 4, author: 'a', text: '\u0000gizli' }, { id: 5, author: 'a', text: 'görünür' }] }] }] }] }
    const r = await asSystem(() => w!.env.services.importer.importAsync(dump, { projectMap: { 'Atlas Stok': 'SR' } }))
    expect(r.comments.added).toBe(1)
    expect(w.env.db.prepare('SELECT text, import_ref FROM document_comment').all()).toEqual([{ text: 'görünür', import_ref: '5' }])
  })

  // Elle düzenlenmiş paket: kayıt satırları değişir, manifest özeti yeniden yazılır.
  const tampered = async (entry: string, edit: (lines: string[]) => string[]): Promise<string | undefined> => {
    p = await pair()
    const s = await seed(p.src)
    const path = await exportTo(p.src, p.dir, [s.project.id as string])
    const z = await ZipReader.open(path)
    const data = Buffer.from(`${edit((await z.read(entry)).toString('utf8').split('\n').filter(Boolean)).join('\n')}\n`)
    const out = await rezip(path, join(p.dir, 'bad.tabtab'), (name, buf) => {
      if (name === entry) return data
      if (name !== 'manifest.json') return undefined
      const m = JSON.parse(buf.toString('utf8')) as { entries: Record<string, { sha256: string; size?: number; bytes?: number }> }
      const e = m.entries[entry]!
      e.sha256 = sha(data)
      return Buffer.from(JSON.stringify(m))
    })
    const svc = p.dst.env.services.transfer
    const sess = await asSystem(() => svc.prepareImport(out, undefined))
    const res = await asSystem(() => svc.applyNow(sess, [{ projectId: s.project.id as string, action: 'new', newCode: 'ZZ' }], { dryRun: false, confirmMerge: false }, ACTOR))
    return res.find((g) => g.id === s.project.id)?.error
  }

  it('benzersizlik iletisi birebir aynı', { timeout: 180_000 }, async () => {
    expect(await tampered('records/label.jsonl', (l) => [...l, l[0]!])).toBe('Benzersizlik çakışması: label.project_id, label.name. "Yeni proje" olarak aktarmayı deneyin.')
  })

  it('yabancı anahtar iletisi birebir aynı', { timeout: 180_000 }, async () => {
    expect(await tampered('records/issue_label.jsonl', (l) => l.map((x) => JSON.stringify({ ...(JSON.parse(x) as object), label_id: 'yok' })))).toBe('Kayıtlar arası bağ tutarsız (eksik ebeveyn); paket eksik ya da başka projelere bağımlı olabilir.')
  })
})

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../../src/db/connection.js'
import { GlossaryService, termKey } from '../../../src/glossary/service.js'
import { ESORT, MiscRepo } from '../../../src/misc/repo.js'
import { DSORT, QSORT, QuestionRepo } from '../../../src/questions/repo.js'
import { asSystem } from '../../helpers.js'
import { tempDb } from '../testdb.js'
import { checkInsert, sourceSql } from './kit.js'
import { asyncOf } from '../../../src/db/async.js'

const NOW = '2026-11-18T10:00:00.000Z'

describe('T3 INSERT biçimleri (AC-2)', () => {
  const [project, general, dm, record] = sourceSql('chat/service.ts', 'chat_channel') as [string, string, string, string]

  it('proje kanalı', () => {
    expect(checkInsert(project, ['c1', 'p', NOW], [['c1', null, NOW]]).constant).toEqual([
      'chat_channel.kind NOT NULL',
      expect.stringMatching(/^chat_channel CHECK \(`record_type` IS NULL/),
    ])
  })

  it('genel kanal', () => {
    expect(checkInsert(general, ['c1', NOW]).constant).toEqual([
      'chat_channel.kind NOT NULL',
      expect.stringMatching(/^chat_channel CHECK \(`record_type` IS NULL/),
      expect.stringMatching(/^chat_channel CHECK \(\(`kind` = 'project'/),
    ])
  })

  it('DM kanalı', () => {
    expect(checkInsert(dm, ['c1', 'a', NOW], [['c1', null, NOW]]).constant).toEqual([
      'chat_channel.kind NOT NULL',
      expect.stringMatching(/^chat_channel CHECK \(`record_type` IS NULL/),
    ])
  })

  it('kayıt kanalı', () => {
    const ok = ['c1', 'p', NOW, 'issue', 'i1']
    expect(checkInsert(record, ok, [['c1', 'p', NOW, 'nope', 'i1'], ['c1', null, NOW, 'issue', 'i1']]).constant).toEqual(['chat_channel.kind NOT NULL'])
  })

  it.each([
    ['proje', project, ['p', NOW]],
    ['genel', general, [NOW]],
    ['dm', dm, ['a', NOW]],
    ['kayıt', record, ['p', NOW, 'issue', 'i1']],
  ])('%s kanalı: başka kimlikle yineleme kısmi benzersiz indekste yutulur', (_n, sql, rest) => {
    const t = tempDb()
    try {
      t.db.pragma('foreign_keys = OFF')
      t.db.prepare(sql).run('c1', ...rest)
      expect(t.db.prepare(sql).run('c2', ...rest).changes).toBe(0)
    } finally {
      t.cleanup()
    }
  })

  it('soru turu', () => {
    const [sql] = sourceSql('questions/repo.ts', 'question_round')
    expect(checkInsert(sql!, ['p', 'r', 't', 'ceo', NOW]).constant).toEqual([])
  })
})

describe('T3 ortak SQL: bugünkü sonuçlar', () => {
  let db: Db
  let cleanup: () => void
  beforeEach(() => {
    ;({ db, cleanup } = tempDb())
    db.pragma('foreign_keys = OFF')
  })
  afterEach(() => cleanup())

  const values = [null, '', 3, 7] as const

  // question_clarification.seq tamsayı birincil anahtardır: oraya boş dize yazılamaz.
  const clar = values.filter((v) => v !== '')
  it.each(values.flatMap((a) => clar.map((c) => [a, c] as const)))('en büyük cevap sırası: cevap=%j netleştirme=%j', async (a, c) => {
    // NOT NULL sütuna NULL yazılamaz: null = satır yok.
    if (a !== null) db.prepare("INSERT INTO question_answer (question_id, seq, by, at) VALUES ('q1', ?, 'ceo', ?)").run(a, NOW)
    if (c !== null) db.prepare("INSERT INTO question_clarification (seq, question_id, comment_id, at) VALUES (?, 'q2', 'm', ?)").run(c + 1, 'x')
    const today = db.prepare('SELECT MAX(COALESCE((SELECT MAX(seq) FROM question_answer), 0), COALESCE((SELECT MAX(seq) FROM question_clarification), 0)) AS m').get() as { m: unknown }
    expect(await new QuestionRepo(asyncOf(db)).maxAnswerSeq()).toBe(today.m)
  })

  it('imleçler yalnız ileri gider; NULL reddedilir', async () => {
    const repo = new QuestionRepo(asyncOf(db))
    const acked: number[] = []
    for (const n of [5, 3, 5, 9]) acked.push(await asSystem(() => repo.ackCursor('a', n)))
    expect(acked).toEqual([5, 5, 5, 9])
    await expect(asSystem(() => repo.ackCursor('a', null as unknown as number))).rejects.toThrow(/NOT NULL/)

    const [sql] = sourceSql('chat/service.ts', 'chat_read_cursor')
    const read = (): unknown => (db.prepare('SELECT last_seq AS s FROM chat_read_cursor').get() as { s: unknown }).s
    const seen = [5, 3, 5, 9].map((n) => (db.prepare(sql!).run('ceo', 'c', n), read()))
    expect(seen).toEqual([5, 5, 5, 9])
    expect(() => db.prepare(sql!).run('ceo', 'c', null)).toThrow(/NOT NULL/)
  })

  it('ad ve anahtar sıralaması NOCASE / printf ile aynı', () => {
    db.exec('CREATE TEMP TABLE s (id integer PRIMARY KEY, title text, key text)')
    const ins = db.prepare('INSERT INTO s (title, key) VALUES (?, ?)')
    ;['b', 'A', 'a', '_x', 'Z', 'ç', 'Ç', '[', ''].forEach((v, i) => ins.run(v, `S-${[10, 2, 1, 100, 9, 3, 20, 4, 11][i]}`))
    const order = (expr: string): number[] => (db.prepare(`SELECT id FROM s ORDER BY ${expr}, id`).all() as Array<{ id: number }>).map((r) => r.id)
    for (const [alias, sort] of [['q', QSORT], ['d', DSORT], ['e', ESORT]] as const) {
      const own = (e: string): string => e.replaceAll(`${alias}.`, '')
      expect(order(own(sort.name))).toEqual(order('title COLLATE NOCASE'))
      expect(order(own(sort.key))).toEqual(order("printf('%03d', length(key)) || key"))
    }
  })

  it('sözlük araması: % ve _ düz karakter, ASCII harf büyüklüğü ayrımsız', async () => {
    const ins = db.prepare("INSERT INTO glossary_term (id, project_id, term, term_key, definition, aliases_json, links_json, created_by, created_at, updated_at) VALUES (?, 'p', ?, ?, ?, '[]', '[]', 'ceo', ?, ?)")
    ;[['1', 'oran%', 'x'], ['2', 'a_b', 'x'], ['3', 'axb', 'Büyük HARF'], ['4', 'oran', '100%']].forEach(([id, term, def]) => ins.run(id, term, termKey(term!), def, NOW, NOW))
    const svc = new GlossaryService({ db: asyncOf(db) } as never)
    const ids = async (q: string): Promise<string[]> => (await svc.list({ kind: 'ceo' }, { q, limit: 50 } as never)).map((r) => r.id).sort()
    expect(await ids('%')).toEqual(['1', '4'])
    expect(await ids('_')).toEqual(['2'])
    expect(await ids('harf')).toEqual(['3'])
    expect(await ids('AXB')).toEqual(['3'])
  })

  it('denetim araması: % ve _ düz karakter, ASCII harf büyüklüğü ayrımsız', async () => {
    const ins = db.prepare("INSERT INTO audit_event (id, at, actor_kind, actor_id, via, action, record_type, record_id, result, summary, prev_hash, hash) VALUES (?, ?, 'ceo', 'ceo', 'rest', 'act', 't', 'r', 'ok', ?, ?, ?)")
    ;['yüzde %5', 'a_b', 'axb Deneme'].forEach((s, i) => ins.run(`e${i}`, NOW, s, i ? `h${i - 1}` : '0'.repeat(64), `h${i}`))
    const repo = new MiscRepo(asyncOf(db))
    const ids = async (q: string): Promise<string[]> => (await repo.listAudit({ q })).items.map((r) => r.id).sort()
    expect(await ids('%')).toEqual(['e0'])
    expect(await ids('_')).toEqual(['e1'])
    expect(await ids('DENEME')).toEqual(['e2'])
  })
})

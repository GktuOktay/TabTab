import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { constraintError, contains, inList, insertOrder, jsonField, triggerAbortCode } from '../../src/db/dialect.js'
import type { Db } from '../../src/db/connection.js'
import { nextCounterAsync, raiseCounterAsync } from '../../src/core/rowops.js'
import { asSystem } from '../helpers.js'
import { tempDb } from './testdb.js'

let t: ReturnType<typeof tempDb>
let db: Db

beforeAll(() => {
  t = tempDb({ migrated: false })
  db = t.db
  db.exec(`
    CREATE TABLE p (id TEXT PRIMARY KEY NOT NULL);
    CREATE TABLE c (id TEXT PRIMARY KEY NOT NULL, a TEXT NOT NULL, b TEXT, n INTEGER CHECK (n > 0), p_id TEXT REFERENCES p(id), UNIQUE (a, b));
    CREATE TRIGGER c_guard BEFORE DELETE ON c BEGIN SELECT RAISE(ABORT, 'no_delete'); END;
    INSERT INTO c (id, a, b, n) VALUES ('1', 'x', 'y', 1);
  `)
})
afterAll(() => t.cleanup())

const caught = (sql: string): unknown => {
  try {
    db.exec(sql)
  } catch (e) {
    return e
  }
  throw new Error(`hata beklenirdi: ${sql}`)
}

describe('constraintError', () => {
  it.each([
    ['unique', "INSERT INTO c (id, a, b) VALUES ('2', 'x', 'y')", 'c.a, c.b'],
    ['pk', "INSERT INTO c (id, a) VALUES ('1', 'z')", 'c.id'],
    ['fk', "INSERT INTO c (id, a, p_id) VALUES ('2', 'z', 'yok')", null],
    ['check', "INSERT INTO c (id, a, n) VALUES ('2', 'z', 0)", 'n > 0'],
    ['notnull', "INSERT INTO c (id) VALUES ('2')", 'c.a'],
  ])('%s', (kind, sql, target) => {
    const err = caught(sql)
    expect(constraintError(err)).toEqual({ kind, target })
    expect(triggerAbortCode(err)).toBeNull()
  })

  it('tetikleyici reddi: yalnız kodu okunur', () => {
    const err = caught('DELETE FROM c')
    expect(triggerAbortCode(err)).toBe('no_delete')
    expect(constraintError(err)).toBeNull()
  })

  it('sıradan Error ve boş değer: ikisi de null', () => {
    for (const e of [new Error('UNIQUE constraint failed: c.a'), null, undefined]) {
      expect(constraintError(e)).toBeNull()
      expect(triggerAbortCode(e)).toBeNull()
    }
  })
})

describe('sorgu parçaları', () => {
  const one = (sql: string, ...params: unknown[]): unknown => db.prepare(sql).pluck().get(...params)

  it('inList', () => {
    const rows = db.prepare(`SELECT id FROM c WHERE id IN ${inList('?')}`).pluck()
    expect(rows.all(JSON.stringify(['1', '9']))).toEqual(['1'])
    expect(rows.all('[]')).toEqual([])
  })

  it('jsonField', () => {
    const sql = `SELECT ${jsonField('?', '$.code')}`
    expect(one(sql, '{"code":"a"}')).toBe('a')
    expect(one(sql, '{}')).toBeNull()
  })

  it('contains', () => {
    const sql = `SELECT ${contains('?', '?')}`
    expect(one(sql, 'abc', 'bc')).toBe(1)
    expect(one(sql, 'abc', 'BC')).toBe(0)
    expect(one(sql, 'a%c', '_')).toBe(0)
    expect(one(sql, null, 'a')).toBeNull()
  })

  it('insertOrder ekleme sırasını verir', () => {
    db.exec("INSERT INTO p VALUES ('z'), ('a')")
    expect(db.prepare(`SELECT id FROM p x ORDER BY ${insertOrder('x')}`).pluck().all()).toEqual(['z', 'a'])
  })
})

it('proje sayacı: 1\'den başlar, taban yalnız yukarı çeker', async () => {
  const c = tempDb()
  try {
    c.db.pragma('foreign_keys = OFF')
    await asSystem(() =>
      c.adb.tx(async () => {
        const next = (kind: string, floor?: number) => nextCounterAsync(c.adb, 'p', kind, floor)
        expect([await next('issue'), await next('issue')]).toEqual([1, 2])
        await raiseCounterAsync(c.adb, 'p', 'issue', 10)
        await raiseCounterAsync(c.adb, 'p', 'issue', 5)
        await raiseCounterAsync(c.adb, 'p', 'issue')
        expect([await next('issue'), await next('issue', 3), await next('answer', 7)]).toEqual([10, 11, 7])
      }),
    )
  } finally {
    c.cleanup()
  }
})

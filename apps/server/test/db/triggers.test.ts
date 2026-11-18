import { afterEach, describe, expect, it } from 'vitest'
import { GENESIS_HASH } from '@tabtab/domain'
import { tempDb } from './testdb.js'

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

const INSERT =
  "INSERT INTO audit_event (id, at, actor_kind, actor_id, via, action, record_type, record_id, result, summary, prev_hash, hash) VALUES (?, '2026-11-18T10:00:00Z', 'ceo', 'ceo', 'rest', 'a', 't', 'r', 'ok', 's', ?, ?)"

describe('TR-1..TR-3 denetim tetikleyicileri', () => {
  function setup() {
    const t = tempDb()
    cleanups.push(t.cleanup)
    t.db.prepare(INSERT).run('e1', GENESIS_HASH, 'h1')
    return t.db
  }

  it('TR-1: UPDATE reddedilir', () => {
    const db = setup()
    expect(() => db.prepare("UPDATE audit_event SET summary='x' WHERE seq=1").run()).toThrow(/audit_append_only/)
  })

  it('TR-2: DELETE reddedilir', () => {
    const db = setup()
    expect(() => db.prepare('DELETE FROM audit_event WHERE seq=1').run()).toThrow(/audit_append_only/)
    expect(() => db.prepare('DELETE FROM audit_event').run()).toThrow(/audit_append_only/)
  })

  it('TR-3: ilk satır yalnız genesis prev_hash ile, sonraki son hash’e bağlanmalı', () => {
    const t = tempDb()
    cleanups.push(t.cleanup)
    expect(() => t.db.prepare(INSERT).run('e0', 'x'.repeat(64), 'hx')).toThrow(/audit_chain_break/)
    t.db.prepare(INSERT).run('e1', GENESIS_HASH, 'h1')
    expect(() => t.db.prepare(INSERT).run('e2', GENESIS_HASH, 'h2')).toThrow(/audit_chain_break/)
    expect(() => t.db.prepare(INSERT).run('e2', 'baska', 'h2')).toThrow(/audit_chain_break/)
    t.db.prepare(INSERT).run('e2', 'h1', 'h2')
    expect(t.db.prepare('SELECT count(*) c FROM audit_event').get()).toEqual({ c: 2 })
  })

  it('UNIQUE(hash) ve UNIQUE(id)', () => {
    const db = setup()
    expect(() => db.prepare(INSERT).run('e2', 'h1', 'h1')).toThrow(/UNIQUE/)
  })
})

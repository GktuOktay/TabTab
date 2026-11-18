import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_MIGRATIONS_DIR } from '../../src/db/migrate.js'
import { lintMigrations } from '../../src/db/migration-lint.js'

const lint = (sql: string, prior = '') => lintMigrations([{ name: 'a', sql: prior }, { name: 'b', sql }])
const rules = (sql: string, prior = '') => lint(sql, prior).map((v) => v.rule)

describe('migration linteri', () => {
  it('gerçek migration klasörü temiz', () => {
    const files = readdirSync(DEFAULT_MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql') && f !== 'triggers.sql')
      .sort()
      .map((f) => ({ name: f, sql: readFileSync(join(DEFAULT_MIGRATIONS_DIR, f), 'utf8') }))
    expect(lintMigrations(files)).toEqual([])
  })

  it.each([
    ['DROP TABLE audit_event', 'protected-drop'],
    ['drop table if exists "spec_version"', 'protected-drop'],
    ['ALTER TABLE audit_event RENAME TO x', 'protected-rename'],
    ['ALTER TABLE x RENAME TO signature', 'protected-rename'],
    ['ALTER TABLE gate_result RENAME COLUMN a TO b', 'protected-rename'],
    ['ALTER TABLE question_answer DROP COLUMN seq', 'protected-drop-column'],
    ['CREATE TABLE `__new_audit_event` (id text)', 'protected-recreate'],
    ['CREATE TABLE audit_event_old (id text)', 'protected-recreate'],
    ['ALTER TABLE audit_event ADD COLUMN x text NOT NULL', 'protected-add-notnull'],
    ['ALTER TABLE signature ADD COLUMN x text UNIQUE', 'protected-add-constraint'],
    ['DELETE FROM audit_event', 'protected-dml'],
    ['INSERT INTO gate_result SELECT * FROM t', 'protected-dml'],
    ['CREATE TRIGGER t BEFORE UPDATE ON x BEGIN SELECT 1; END', 'trigger-in-migration'],
  ])('reddeder: %s', (sql, rule) => {
    expect(rules(sql)).toContain(rule)
  })

  it('aynı korunan tabloyu ikinci kez yaratmak reddedilir; ilk yaratma serbest', () => {
    expect(rules('CREATE TABLE audit_event (a text)')).toEqual([])
    expect(rules('CREATE TABLE audit_event (a text)', 'CREATE TABLE audit_event (a text)')).toEqual(['protected-recreate'])
  })

  it('serbest: NULL’lanabilir ya da varsayılanlı ADD COLUMN, korumasız tabloda her şey, yorumlar', () => {
    expect(rules('ALTER TABLE audit_event ADD COLUMN a text')).toEqual([])
    expect(rules('ALTER TABLE audit_event ADD COLUMN a integer NOT NULL DEFAULT 1')).toEqual([])
    expect(rules('DROP TABLE notification; ALTER TABLE n RENAME TO notification')).toEqual([])
    expect(rules('-- DROP TABLE audit_event\n/* ALTER TABLE audit_event RENAME TO x */ SELECT 1')).toEqual([])
    expect(rules("INSERT INTO t VALUES ('DROP TABLE audit_event;')")).toEqual([])
  })
})

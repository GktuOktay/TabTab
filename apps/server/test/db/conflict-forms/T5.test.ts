// Spec 0030 AC-2: F1-T5 tablolarının ON CONFLICT biçimleri; git/ci aday sha sırası.
import { describe, expect, it } from 'vitest'
import { GitCiService } from '../../../src/git/ci.js'
import { tempDb } from '../testdb.js'
import { checkInsert, sourceSql } from './kit.js'
import { asyncOf } from '../../../src/db/async.js'

const NOW = '2026-11-18T10:00:00.000Z'
const SHA = 'a'.repeat(40)

describe('F1-T5 ekleme biçimleri', () => {
  it('git_commit: tekrar satır eklemez; NULL ve kural dışı sha hata verir', () => {
    const [sql] = sourceSql('git/repo.ts', 'git_commit')
    const ok = ['c', 'p', SHA, 'a', NOW, 's', null, NOW]
    expect(checkInsert(sql!, ok, [ok.map((v) => (v === SHA ? 'abc' : v))]).constant).toEqual([])
  })

  it.each([
    ['git/repo.ts', 'git_commit_issue', ['c', 'i']],
    ['git/ci.ts', 'git_check_issue', ['p', SHA, 'i']],
  ])('%s %s: tekrar satır eklemez; NULL hata verir', (file, table, params) => {
    const [sql] = sourceSql(file, table)
    expect(checkInsert(sql!, params).constant).toEqual([])
  })

  it('yoklanacak sha sırası: yeni tarih önce, eşit tarihte ekleme sırası; iki iş bağı yinelemez', async () => {
    const t = tempDb()
    try {
      t.db.pragma('foreign_keys = OFF')
      const commit = t.db.prepare('INSERT INTO git_commit (id, project_id, sha, author, authored_at, subject, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      const link = t.db.prepare('INSERT INTO git_commit_issue (commit_id, issue_id) VALUES (?, ?)')
      for (const [s, at] of [['c', NOW], ['a', NOW], ['d', NOW], ['b', NOW], ['e', '2026-11-19T10:00:00.000Z']] as const) {
        commit.run(s, 'p', s.repeat(40), 'x', at, 'x', NOW)
        link.run(s, 'i1')
        link.run(s, 'i2')
      }
      const service = new GitCiService({ db: asyncOf(t.db) } as never, null as never, null)
      expect((await service['candidateShas']('p')).map((s) => s[0])).toEqual(['e', 'c', 'a', 'd', 'b'])
    } finally {
      t.cleanup()
    }
  })
})

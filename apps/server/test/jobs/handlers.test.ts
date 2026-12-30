import { afterEach, describe, expect, it } from 'vitest'
import { openDatabase } from '../../src/db/connection.js'
import { backupSnapshotJob, cleanupJob, walCheckpointJob } from '../../src/jobs/handlers.js'
import { workerExecutor } from '../../src/jobs/worker.js'
import { tempDb } from '../db/testdb.js'

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})
const mk = () => {
  const t = tempDb()
  cleanups.push(t.cleanup)
  return t
}
const NOW = '2026-11-18T12:00:00.000Z'

describe('temizlik işi (§13)', () => {
  it('24 saatten eski idempotency_key, süresi geçmiş session ve challenge silinir; taze olanlar kalır', () => {
    const { db, path } = mk()
    const idem = db.prepare("INSERT INTO idempotency_key (principal_key, key, request_hash, created_at) VALUES (?, ?, 'h', ?)")
    idem.run('ceo', 'old', '2026-11-17T11:59:59.000Z')
    idem.run('ceo', 'fresh', '2026-11-17T12:00:01.000Z')
    const ses = db.prepare("INSERT INTO session (id_hash, created_at, last_seen_at, expires_at, csrf_token_hash, revoked_at) VALUES (?, 't', 't', ?, 'c', ?)")
    ses.run('expired', '2026-11-18T11:00:00.000Z', null)
    ses.run('active', '2026-11-18T13:00:00.000Z', null)
    ses.run('revoked-old', '2026-11-19T00:00:00.000Z', '2026-11-16T00:00:00.000Z')
    const ch = db.prepare("INSERT INTO webauthn_challenge (nonce, purpose, challenge, created_at, expires_at) VALUES (?, 'login', 'c', 't', ?)")
    ch.run('n1', '2026-11-18T11:59:00.000Z')
    ch.run('n2', '2026-11-18T12:01:00.000Z')
    db.prepare("INSERT INTO audit_event (id,at,actor_kind,actor_id,via,action,record_type,record_id,result,summary,prev_hash,hash) VALUES ('a','t','ceo','ceo','rest','x','t','r','ok','s','" + '0'.repeat(64) + "','h')").run()

    expect(cleanupJob(path, { nowIso: NOW })).toEqual({ idempotencyKeys: 1, sessions: 2, challenges: 1, events: 0, usageDays: 0 })
    expect((db.prepare('SELECT key FROM idempotency_key').all() as Array<{ key: string }>).map((r) => r.key)).toEqual(['fresh'])
    expect((db.prepare('SELECT id_hash FROM session').all() as Array<{ id_hash: string }>).map((r) => r.id_hash)).toEqual(['active'])
    expect((db.prepare('SELECT nonce FROM webauthn_challenge').all() as Array<{ nonce: string }>).map((r) => r.nonce)).toEqual(['n2'])
    expect(db.prepare('SELECT count(*) c FROM audit_event').get()).toEqual({ c: 1 }) // denetime dokunulmaz
  })
})

describe('temizlik işi: günlük ajan sayaçları (spec-0041 REQ-14, AC-13)', () => {
  it('90 günden eski sayaç silinir, 90 günlük olan kalır; gün sınırı UTC', () => {
    const { db, path } = mk()
    db.prepare("INSERT INTO agent (id, display_name, created_at) VALUES ('a1', 'a1', 't')").run()
    const add = db.prepare("INSERT INTO agent_usage_day (agent_id, day, requests, writes) VALUES ('a1', ?, 1, 1)")
    // NOW 2026-11-18: 90 gün önce 2026-08-20, 91 gün önce 2026-08-19.
    for (const day of ['2026-08-19', '2026-08-20', '2026-11-18']) add.run(day)
    const days = () => (db.prepare('SELECT day FROM agent_usage_day ORDER BY day').all() as Array<{ day: string }>).map((r) => r.day)

    expect(cleanupJob(path, { nowIso: '2026-11-18T23:59:59.999Z' }).usageDays).toBe(1)
    expect(days()).toEqual(['2026-08-20', '2026-11-18'])
    expect(cleanupJob(path, { nowIso: '2026-11-19T00:00:00.000Z' }).usageDays).toBe(1)
    expect(days()).toEqual(['2026-11-18'])
  })
})

describe('WAL checkpoint işi', () => {
  it('wal_checkpoint(TRUNCATE) WAL dosyasını sıfırlar', async () => {
    const { db, path } = mk()
    db.exec('CREATE TABLE big (a)')
    for (let i = 0; i < 50; i++) db.prepare('INSERT INTO big VALUES (?)').run('x'.repeat(2000))
    const r = await workerExecutor<{ busy: number; log: number; checkpointed: number }>('wal-checkpoint', path)
    expect(r.busy).toBe(0)
    expect(walCheckpointJob(path)).toMatchObject({ busy: 0, log: 0 })
  })
})

describe('yedek anlık görüntüsü', () => {
  it('VACUUM INTO salt okunur bağlantıdan, yazıcı açıkken; integrity ok; içerik kopyalanır', async () => {
    const { db, path, dir } = mk()
    db.exec('CREATE TABLE t (a)')
    db.prepare('INSERT INTO t VALUES (?)').run('veri')
    const out = `${dir}/snap.db`
    const r = await workerExecutor<{ integrity: string }>('backup-snapshot', path, { outPath: out })
    expect(r.integrity).toBe('ok')
    const copy = openDatabase(out, { readonly: true })
    expect(copy.prepare('SELECT a FROM t').get()).toEqual({ a: 'veri' })
    copy.close()
    expect(() => backupSnapshotJob(path, { outPath: out })).toThrow() // var olan dosyanın üzerine yazılmaz
  })

  it('worker hatası Promise reddi olarak döner', async () => {
    await expect(workerExecutor('audit-verify', '/yok/yok.db', {})).rejects.toThrow()
  })
})

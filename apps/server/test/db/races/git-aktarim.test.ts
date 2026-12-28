import { setTimeout as sleep } from 'node:timers/promises'
import { afterEach, describe, expect, it } from 'vitest'
import { GithubCiFetcher } from '../../../src/git/ci-github.js'
import { GitRepo } from '../../../src/git/repo.js'
import { gitBytes } from '../../../src/git/cli.js'
import type { GitRun } from '../../../src/git/ports.js'
import { PenpotClient } from '../../../src/penpot/client.js'
import { git, gitEnv, type GitEnv } from '../../git/helpers.js'
import { asSystem } from '../../helpers.js'
import { body, etagOf, idemKey } from '../../work/env.js'
import { anchorsSpooled, holdLock, queued, tempDb, until } from '../testdb.js'

// spec-0031 Ek A: git yürütme ve eşitleme yarışları (Y15, Y18, Y21) ve dış çağrıların işlem dışında kalışı (AC-11).
// Başka bağlantı yazma kilidini tutar, istek sıraya girer, kilit bırakılmadan önce durum değiştirilir.

let w: GitEnv
let lock: ReturnType<typeof holdLock> | undefined
afterEach(async () => {
  lock = undefined
  await w?.close()
})

type Hooks = { runHooks(id: string, decision: 'approved' | 'rejected', key: string): Promise<void> }
const hooks = (): Hooks => w.env.services.approvals as unknown as Hooks
const count = (table: string): number => (w.env.db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c
const action = () => w.env.db.prepare('SELECT status, result FROM git_action').get() as { status: string; result: string | null }
const NOW = '2026-11-18T10:00:00.000Z'

async function setup() {
  w = await gitEnv()
  const p = await w.project('SR')
  const repo = w.repo('sr', ['ilk'])
  expect((await w.ceo('PUT', `/projects/${p.id}/git`, { body: { repoPath: repo } })).statusCode).toBe(200)
  const ag = await w.agent('devops', ['read', 'write:approvals'])
  const request = (input: Record<string, unknown>) => ag.req('POST', `/projects/${p.id}/git/actions`, { body: input, headers: { 'idempotency-key': idemKey() } })
  const autoTag = async () => expect((await w.ceo('PUT', '/approval-policies/git_tag', { body: { mode: 'auto' } })).statusCode).toBe(200)
  return { p, repo, request, autoTag }
}

/** Kararın kancaları (git yürütmesi) başlarken yazma kilidi alınır: `requested → running` sırada bekler. */
function lockAtHooks(): void {
  const target = hooks()
  const real = target.runHooks.bind(target)
  target.runHooks = async (...a) => {
    // Ham kilit ancak sıra boşken alınır: açık bir yazma işlemiyle aynı anda istenirse olay döngüsü onu bitiremez.
    await until(() => queued(w.env.adb) === 0)
    lock = holdLock(w.env.path)
    return real(...a)
  }
}

async function whileQueued(change: (sql: ReturnType<typeof holdLock>['sql']) => void): Promise<void> {
  await until(() => lock !== undefined && queued(w.env.adb) >= 1)
  change(lock!.sql)
  lock!.release()
}

/** CEO'nun oturum onayıyla push; yürütme sırada beklerken `change` uygulanır. */
async function pushWhileQueued(change: (sql: ReturnType<typeof holdLock>['sql'], approvalId: string) => void) {
  const env = await setup()
  const { approvalId } = body<{ approvalId: string }>(await env.request({ kind: 'push', branch: 'main' }))
  const cur = await w.ceo('GET', `/approvals/${approvalId}`)
  await anchorsSpooled(w.env.db)
  lockAtHooks()
  // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
  const decided = w.ceoMatch('POST', `/approvals/${approvalId}/decide`, etagOf(cur), { decision: 'approved' })
  await whileQueued((sql) => change(sql, approvalId))
  expect((await decided).statusCode).toBe(200)
  return env
}

describe('Y21 yürütme kapıları koşu işleminde okunur', () => {
  it('push: onay beklerken düşerse eylem failed, yürütücü çağrılmaz', async () => {
    await pushWhileQueued((sql, id) => expect(sql("UPDATE approval SET status = 'rejected' WHERE id = ?", id)).toBe(1))
    expect(action()).toEqual({ status: 'failed', result: 'not_approved' })
    expect(w.exec.calls).toHaveLength(0)
  })

  it('push: bağlantı beklerken kalkarsa eylem failed, yürütücü çağrılmaz', async () => {
    await pushWhileQueued((sql) => expect(sql('DELETE FROM git_connection')).toBe(1))
    expect(action()).toEqual({ status: 'failed', result: 'not_connected' })
    expect(w.exec.calls).toHaveLength(0)
  })

  it('push: proje beklerken arşivlenirse eylem failed, yürütücü çağrılmaz', async () => {
    await pushWhileQueued((sql) => expect(sql('UPDATE project SET archived_at = ?', NOW)).toBe(1))
    expect(action()).toEqual({ status: 'failed', result: 'project_archived' })
    expect(w.exec.calls).toHaveLength(0)
  })

  it('push: bakım kipi beklerken açılırsa eylem failed, yürütücü çağrılmaz', async () => {
    await pushWhileQueued((sql) => expect(sql("INSERT INTO system_flag (key, value, updated_at) VALUES ('maintenance', ?, ?)", NOW, NOW)).toBe(1))
    expect(action()).toEqual({ status: 'failed', result: 'maintenance' })
    expect(w.exec.calls).toHaveLength(0)
  })

  it('auto: isteyenin yetkisi beklerken düşerse eylem failed, yürütücü çağrılmaz', async () => {
    const { request, autoTag } = await setup()
    await autoTag()
    await anchorsSpooled(w.env.db)
    lockAtHooks()
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const sent = request({ kind: 'tag', tag: 'v1' })
    await whileQueued((sql) => expect(sql('UPDATE agent_token SET revoked_at = ?', NOW)).toBeGreaterThan(0))
    await sent
    expect(action()).toEqual({ status: 'failed', result: 'requester_revoked' })
    expect(w.exec.calls).toHaveLength(0)
  })

  it('push: bağlantı beklerken başka klona çevrilirse push eski yola gitmez', async () => {
    let next = ''
    const { repo } = await pushWhileQueued((sql) => {
      next = w.repo('yeni')
      expect(sql('UPDATE git_connection SET repo_path = ?', next)).toBe(1)
    })
    expect(w.exec.calls.map((c) => c.repoPath)).toEqual([next])
    expect(next).not.toBe(repo)
  })

  async function syncWhileQueued(change: (sql: ReturnType<typeof holdLock>['sql']) => void, code: Record<string, unknown>) {
    const { p, repo } = await setup()
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'ikinci')
    const reader = (w.env.services.git as unknown as { git: { reader: { log(...a: unknown[]): Promise<unknown> } } }).git.reader
    const real = reader.log.bind(reader)
    reader.log = async (...a) => {
      const out = await real(...a)
      lock = holdLock(w.env.path)
      return out
    }
    await anchorsSpooled(w.env.db)
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const run = expect(asSystem(() => w.env.services.git.syncProject(p.id))).rejects.toMatchObject(code)
    await whileQueued(change)
    await run
    expect(count('git_commit')).toBe(0)
  }

  it('eşitleme: proje yazma sırasında beklerken arşivlenirse 0 satır', async () => {
    await syncWhileQueued((sql) => sql('UPDATE project SET archived_at = ?', NOW), { status: 409, extra: { subcode: 'project_archived' } })
  })

  it('eşitleme: bağlantı yazma sırasında beklerken kalkarsa 0 satır', async () => {
    await syncWhileQueued((sql) => sql('DELETE FROM git_connection'), { status: 409, extra: { subcode: 'git_not_connected' } })
  })

  it('CI sonucu: proje yazma sırasında beklerken arşivlenirse 0 satır', async () => {
    const { p } = await setup()
    await anchorsSpooled(w.env.db)
    lock = holdLock(w.env.path)
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const run = asSystem(() => w.env.services.gitCi.ingest(p.id, 'a'.repeat(40), [{ name: 'ci', status: 'completed', conclusion: 'success', url: null }]))
    await whileQueued((sql) => sql('UPDATE project SET archived_at = ?', NOW))
    await run
    expect(count('git_check_run')).toBe(0)
  })
})

describe('Y15 tek karar, tek yürütme', () => {
  it('aynı onaylı eylem için 10 eşzamanlı kanca: yürütücü tam bir kez', async () => {
    const { request, autoTag } = await setup()
    await autoTag()
    const target = hooks()
    const real = target.runHooks.bind(target)
    let id = ''
    target.runHooks = async (approvalId) => {
      id = approvalId
    }
    await request({ kind: 'tag', tag: 'v1' })
    await anchorsSpooled(w.env.db)
    lock = holdLock(w.env.path)
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const all = Promise.all(Array.from({ length: 10 }, () => asSystem(() => real(id, 'approved', 'k'))))
    await until(() => queued(w.env.adb) === 10)
    lock.release()
    await all
    expect(w.exec.calls).toHaveLength(1)
    expect(action().status).toBe('succeeded')
  })

  it('onay ve ret karışık 10 karar: 1 karar, yürütücü en çok bir kez', async () => {
    const { request } = await setup()
    const { approvalId } = body<{ approvalId: string }>(await request({ kind: 'push', branch: 'main' }))
    const etag = etagOf(await w.ceo('GET', `/approvals/${approvalId}`))
    const res = await Promise.all(Array.from({ length: 10 }, (_, i) => w.ceoMatch('POST', `/approvals/${approvalId}/decide`, etag, i % 2 ? { decision: 'rejected', note: 'hayır' } : { decision: 'approved' })))
    expect(res.filter((r) => r.statusCode === 200)).toHaveLength(1)
    const ok = (w.env.db.prepare('SELECT status FROM approval WHERE id = ?').get(approvalId) as { status: string }).status
    expect(w.exec.calls).toHaveLength(ok === 'approved' ? 1 : 0)
    expect(action().status).toBe(ok === 'approved' ? 'succeeded' : 'rejected')
  })
})

describe('Y18 dış etkiden sonraki yazma', () => {
  it('push sonrası yazma kilidi 5 sn\'den uzun tutulsa da sonuç yazılır: eylem running kalmaz', async () => {
    const { request } = await setup()
    const { approvalId } = body<{ approvalId: string }>(await request({ kind: 'push', branch: 'main' }))
    const cur = await w.ceo('GET', `/approvals/${approvalId}`)
    const real = w.exec.run.bind(w.exec)
    w.exec.run = async (a: GitRun) => {
      const out = await real(a)
      while (queued(w.env.adb) > 0) await sleep(5) // ham kilit ancak sıra boşken alınır
      const held = holdLock(w.env.path)
      // eslint-disable-next-line tabtab/promise-handled -- kilit bilerek arka planda, süre dolunca bırakılır
      void sleep(5_500).then(held.release)
      return out
    }
    expect((await w.ceoMatch('POST', `/approvals/${approvalId}/decide`, etagOf(cur), { decision: 'approved' })).statusCode).toBe(200)
    expect(action().status).toBe('succeeded')
  }, 30_000)
})

describe('AC-11 git ve Penpot dış çağrıları işlem içinde hata verir', () => {
  const inTx = (fn: () => Promise<unknown>) => asSystem(() => w.env.adb.tx(fn))

  it('git süreçleri, GitHub ve Penpot çağrıları işlemden reddedilir, hiçbir istek gitmez', async () => {
    const { repo } = await setup()
    let fetched = 0
    const fetchFn = async () => {
      fetched++
      return new Response('{}')
    }
    const reader = (w.env.services.git as unknown as { git: { reader: { branches(r: string): Promise<unknown> } } }).git.reader
    const github = new GithubCiFetcher('https://api.invalid', undefined, fetchFn)
    const penpot = new PenpotClient(async () => 'https://penpot.invalid', fetchFn, () => null)
    await expect(inTx(() => reader.branches(repo))).rejects.toMatchObject({ code: 'external_in_tx' })
    await expect(inTx(() => gitBytes(repo, ['rev-parse', 'HEAD']))).rejects.toMatchObject({ code: 'external_in_tx' })
    await expect(inTx(() => github.checkRuns('a/b', 'a'.repeat(40)))).rejects.toMatchObject({ code: 'external_in_tx' })
    await expect(inTx(() => penpot.metadata('f', null, null))).rejects.toThrow()
    expect(fetched).toBe(0)
  })

  it('inspectRepo süreç başlatmaz: işlem içinden çağrılır', async () => {
    const { p, repo } = await setup()
    await expect(inTx(() => w.env.services.git.inspectRepo(repo, { branch: 'main', ignoreProject: p.id }))).resolves.toMatchObject({ ok: true })
  })
})

describe('GitRepo.applySync', () => {
  it('toplu eşitlemede bir satır düşerse hiçbiri yazılmaz', async () => {
    const t = tempDb()
    try {
      t.db.pragma('foreign_keys = OFF')
      const repo = new GitRepo(t.adb)
      let n = 0
      const commit = { sha: 'a'.repeat(40), author: 'x', authoredAt: 'n', subject: 's', body: '', branch: 'main', issueKeys: [] }
      await expect(asSystem(() => repo.applySync('p', 'n', () => `gm${++n}`, [commit], [{ name: 'main', headSha: null as unknown as string }]))).rejects.toThrow(/NOT NULL/)
      expect(t.db.prepare('SELECT COUNT(*) AS c FROM git_commit').get()).toEqual({ c: 0 })
    } finally {
      t.cleanup()
    }
  })
})

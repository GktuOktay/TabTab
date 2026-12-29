import { copyFileSync, rmSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextCounterAsync } from '../../../src/core/rowops.js'
import { FileStore } from '../../../src/files/store.js'
import { asSystem } from '../../helpers.js'
import { body } from '../../work/env.js'
import { ACTOR, exportTo, pair, seed, type Pair, type Seed } from '../../transfer/fixture.js'
import { until } from '../testdb.js'

// spec-0031 Ek A Y4 ve Ek G: içe aktarma sırasında sayaçlar, tek çalışan aktarım, ilk hatanın korunması.

let p: Pair | undefined
afterEach(async () => {
  vi.restoreAllMocks()
  await p?.close()
  p = undefined
})

const OPTS = { dryRun: false, confirmMerge: false }
async function session(alter?: (s: Seed) => void) {
  const env = (p = await pair())
  const s = await seed(env.src)
  alter?.(s)
  const up = `${env.dir}/up.bin`
  copyFileSync(await exportTo(env.src, env.dir, [s.project.id as string]), up)
  const transfer = env.dst.env.services.transfer
  return { env, s, transfer, sess: await asSystem(() => transfer.prepareImport(up, undefined)) }
}
const finished = async (read: () => { state: string }): Promise<void> => until(() => read().state !== 'running')

describe('Y4 sayaç', () => {
  it('aynı işlemde 10 paralel numara: 10 ayrı, ardışık', async () => {
    const env = (p = await pair())
    const db = env.dst.env.adb
    const got = await asSystem(() => db.tx(() => Promise.all(Array.from({ length: 10 }, () => nextCounterAsync(db, '*', 'spec')))))
    expect([...got].sort((a, b) => a - b)).toEqual(Array.from({ length: 10 }, (_, i) => got[0]! + i))
  })

  it('aktarım sırasında açılan 10 iş çakışmaz: 10 ardışık numara', async () => {
    const { env, transfer, sess } = await session()
    const target = await env.dst.project('DD')
    const job = await asSystem(() => transfer.startApply(sess.id, [], OPTS, ACTOR))
    // Aktarım arka planda sürerken 10 iş açılır.
    expect(transfer.job(job.id).state).toBe('running')
    const res = await Promise.all(Array.from({ length: 10 }, (_, i) => env.dst.ceo('POST', '/issues', { body: { projectId: target.id, title: `iş ${i}` } })))
    await finished(() => transfer.job(job.id))
    expect(transfer.job(job.id).result).toMatchObject({ groups: expect.arrayContaining([expect.objectContaining({ code: 'SR', status: 'applied' })]) })
    expect(res.map((r) => r.statusCode)).toEqual(Array(10).fill(201))
    expect(res.map((r) => Number(body<{ key: string }>(r).key.split('-')[1])).sort((a, b) => a - b)).toEqual(Array.from({ length: 10 }, (_, i) => i + 1))
  })
})

describe('içe aktarma', () => {
  it('aynı anda iki uygulama: biri koşar, öteki busy', async () => {
    const { transfer, sess } = await session()
    const res = await asSystem(() => Promise.allSettled([transfer.startApply(sess.id, [], OPTS, ACTOR), transfer.startApply(sess.id, [], OPTS, ACTOR)]))
    expect(res.map((r) => r.status)).toEqual(['fulfilled', 'rejected'])
    expect(res[1]).toMatchObject({ reason: { code: 'busy' } })
    if (res[0]!.status === 'fulfilled') {
      const { id } = res[0]!.value
      await finished(() => transfer.job(id))
    }
  })

  it('düşen içe aktarma kendi hatasını bildirir', async () => {
    const { env, transfer, sess } = await session((s) => {
      // İmza eski sürümde kalsın: uygulama güncel sürümü geçici olarak geri çeker.
      const db = p!.src.env.db
      db.prepare("INSERT INTO spec_version (spec_id, n, label, body, body_hash, summary, author, author_token_id, created_at) SELECT spec_id, 2, '0.2', body, body_hash, summary, author, author_token_id, created_at FROM spec_version WHERE spec_id = ? AND n = 1").run(s.spec.id)
      db.prepare('UPDATE spec SET current_version = 2 WHERE id = ?').run(s.spec.id)
    })
    env.dst.env.db.exec("CREATE TRIGGER t_ilk BEFORE INSERT ON signature BEGIN SELECT RAISE(ABORT, 'ilk_hata'); END")
    const res = await asSystem(() => transfer.applyNow(sess, [], OPTS, ACTOR))
    expect(res.find((g) => g.code === 'SR')).toMatchObject({ status: 'failed', error: 'ilk_hata' })
  })

  const rows = () => ['project', 'file'].map((t) => (p!.dst.env.db.prepare(`SELECT COUNT(*) c FROM ${t}`).get() as { c: number }).c)

  it('bayt yazımdan sonra depodan kalkmışsa grup satır yazmaz', async () => {
    const { transfer, sess } = await session()
    const real = FileStore.prototype.publishFile
    vi.spyOn(FileStore.prototype, 'publishFile').mockImplementation(async function (this: FileStore, sha, tmp) {
      const r = await real.call(this, sha, tmp)
      rmSync(this.path(sha))
      return r
    })
    const res = await asSystem(() => transfer.applyNow(sess, [], OPTS, ACTOR))
    expect(res.find((g) => g.code === 'SR')).toMatchObject({ status: 'failed', error: expect.stringContaining('depoda yok') })
    expect(rows()).toEqual([0, 0])
  })

  it('logosunun baytı ne pakette ne depoda olan proje yazılmaz', async () => {
    const { transfer, sess } = await session(() => p!.src.env.db.prepare('UPDATE project SET logo_sha = ?').run('a'.repeat(64)))
    const res = await asSystem(() => transfer.applyNow(sess, [], OPTS, ACTOR))
    expect(res.find((g) => g.code === 'SR')).toMatchObject({ status: 'failed', error: expect.stringContaining('depoda yok') })
    expect(rows()).toEqual([0, 0])
  })

  it('logosunun baytı ne pakette ne depoda olan yeni proje sürümü hedefteki satırı değiştirmez', async () => {
    const { env, s, transfer, sess } = await session()
    const opts = { dryRun: false, confirmMerge: true }
    const project = () => env.dst.env.db.prepare('SELECT logo_sha, updated_at FROM project WHERE id = ?').get(s.project.id) as object
    await asSystem(() => transfer.applyNow(sess, [], opts, ACTOR))
    const before = project()
    env.src.env.db.prepare('UPDATE project SET logo_sha = ?, updated_at = ? WHERE id = ?').run('a'.repeat(64), '2099-01-01T00:00:00.000Z', s.project.id)
    const up = `${env.dir}/up2.bin`
    copyFileSync(await exportTo(env.src, env.dir, [s.project.id as string]), up)
    const newer = await asSystem(() => transfer.prepareImport(up, undefined))
    const res = await asSystem(() => transfer.applyNow(newer, [], opts, ACTOR))
    expect(res.find((g) => g.code === 'SR')).toMatchObject({ status: 'failed', error: expect.stringContaining('depoda yok') })
    expect(project()).toEqual(before)
  })

  it('kaynakta baytı olmayan dosyanın kaydı yine gelir', async () => {
    const { transfer, sess } = await session((s) => rmSync(p!.src.env.services.files.store.path(s.fileSha)))
    const res = await asSystem(() => transfer.applyNow(sess, [], OPTS, ACTOR))
    expect(res.find((g) => g.code === 'SR')).toMatchObject({ status: 'applied', files: { missing: 1 } })
    expect(rows()).toEqual([1, 1])
  })
})

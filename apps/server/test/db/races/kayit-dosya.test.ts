import { createHash } from 'node:crypto'
import { existsSync, unlinkSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { declareAuthority, runInContext } from '../../../src/db/async.js'
import { AppError } from '../../../src/http/problem.js'
import { asSystem, later } from '../../helpers.js'
import { b3Env, JPEG, type B3Env } from '../../b3/env.js'
import { etagOf, workEnv, type WorkEnv } from '../../work/env.js'
import { holdLock, queued, until } from '../testdb.js'

// spec-0031 Ek A: soru, belge, planlama, beklenen ve dosya yarışları (Y2, Y6, Y9, Y11, Y19, Y21). Gecikme ve yazma kilidi ile
// istekler iç içe geçer; K2 ve K3 bu yüzden kapalıdır.

let w: WorkEnv | B3Env | undefined
afterEach(async () => {
  vi.restoreAllMocks()
  await w?.close()
  w = undefined
})

const count = (table: string, where = '1 = 1'): number => (w!.env.db.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE ${where}`).get() as { c: number }).c
const ceo = { kind: 'ceo', sessionId: 's', customerView: false } as const
const ctx = { principal: ceo, requestId: null }
const NOW = '2026-11-18T10:00:00.000Z'
const NONCE = 'deneme-nonce-deneme-nonce'
const ASSERTION = { id: 'yok', rawId: 'yok', type: 'public-key' as const, response: { clientDataJSON: 'AAAA', authenticatorData: 'AAAA', signature: 'AAAA' } }

/** Yazma kilidi tutulurken `n` istek de sıraya girer. */
async function queuedTogether<T>(n: number, fn: (i: number) => Promise<T>): Promise<T[]> {
  const lock = holdLock(w!.env.path)
  // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
  const all = Promise.all(Array.from({ length: n }, (_, i) => fn(i)))
  await until(() => queued(w!.env.adb) === n)
  lock.release()
  return all
}

async function setup() {
  const env = (w = await workEnv())
  const p = await env.project('SR')
  return { env, p, s: env.env.services }
}

const question = async (s: WorkEnv['env']['services'], projectId: string, title: string) => (await asSystem(() => s.questions.create(ctx, { projectId, title, options: [{ label: 'a' }, { label: 'b' }] } as never))).value.row

describe('Y2, Y9 sürüm koşulu', () => {
  it('question, document, requirement: aynı If-Match ile 10 yazma: 1 başarı, sürüm tam 1 artar; eski sürümle yazma 409', async () => {
    const { env, p, s } = await setup()
    const q = await question(s, p.id, 'Soru')
    const doc = (await asSystem(() => s.docs.createDocument(ctx, { projectId: p.id, title: 'Belge', body: 'ilk', format: 'markdown', kind: 'belge', book: '' } as never))).value.row
    const req = (await asSystem(() => s.planning.createRequirement(ctx, { projectId: p.id, title: 'İster', acceptance: [] } as never))).value.row
    const etag = async (url: string): Promise<string> => etagOf(await env.ceo('GET', url))
    const cases = [
      { url: `/questions/${q.id}`, send: (tag: string) => env.ceoMatch('POST', `/questions/${q.id}/answer`, tag, { custom: 'metin' }), stale: () => asSystem(() => s.questions['d'].questions.update('question', q.id, {}, NOW, 1)) },
      { url: `/documents/${doc.id}`, send: (tag: string, i: number) => env.ceoMatch('PATCH', `/documents/${doc.id}`, tag, { body: `sürüm ${i}` }), stale: () => asSystem(() => s.docs.docs.updateRow('document', doc.id, { title: 'eski' }, NOW, 1)) },
      { url: `/requirements/${req.id}`, send: (tag: string, i: number) => env.ceoMatch('PATCH', `/requirements/${req.id}`, tag, { title: `başlık ${i}` }), stale: () => asSystem(() => s.planning.repo.update('requirements', req.id, {}, NOW, 1)) },
    ]
    for (const c of cases) {
      const tag = await etag(c.url)
      const res = await queuedTogether(10, (i) => c.send(tag, i))
      expect(res.map((r) => r.statusCode).sort(), c.url).toEqual([200, ...Array(9).fill(412)])
      await expect(later(c.stale), c.url).rejects.toMatchObject({ status: 409, code: 'version_conflict' })
    }
    expect(count('question', 'version = 2')).toBe(1)
    expect(count('document', 'version = 2 AND current_version = 2')).toBe(1)
    expect(count('requirement', 'version = 2')).toBe(1)
  })
})

describe('Y6 cevap sırası', () => {
  it('10 cevap: sıra boşluksuz', async () => {
    const { p, s } = await setup()
    const qs: Array<{ id: string; version: number }> = []
    for (let i = 0; i < 10; i++) qs.push(await question(s, p.id, `Soru ${i}`))
    const answer = (q: { id: string }, rowVersion: number) => asSystem(() => s.questions.answer(ctx, q.id, { custom: 'metin' } as never, { id: q.id, rowVersion }))
    // Araya giren ve geri alınan cevaplar da numara harcamaz: numara yazma işleminin içinde alınır.
    // eslint-disable-next-line tabtab/promise-handled -- söz çağırana döner ve orada beklenir
    const all = await Promise.allSettled(qs.flatMap((q) => [answer(q, q.version + 1), answer(q, q.version)]))
    expect(all.filter((r) => r.status === 'fulfilled')).toHaveLength(10)
    const seqs = (w!.env.db.prepare('SELECT seq FROM question_answer ORDER BY seq').all() as Array<{ seq: number }>).map((r) => r.seq)
    expect(seqs).toEqual(Array.from({ length: 10 }, (_, i) => seqs[0]! + i))
  })
})

describe('karar işleminde kimlik koşulu', () => {
  async function proposed() {
    const { p, s } = await setup()
    const q = await question(s, p.id, 'Soru')
    const answered = (await asSystem(() => s.questions.answer(ctx, q.id, { custom: 'metin' } as never, { id: q.id, rowVersion: q.version }))).value.row
    const d = (await asSystem(() => s.questions.toDecision(ctx, q.id, { id: q.id, rowVersion: answered.version }))).value.row
    vi.spyOn(s.identity, 'verifyBound').mockResolvedValue({ credentialId: 'yok' } as never)
    return { s, d, match: { id: d.id, rowVersion: d.version }, option: (w!.env.db.prepare('SELECT id FROM decision_option WHERE decision_id = ?').get(d.id) as { id: string }).id }
  }

  it('kabulde kimlik koşulu karar işleminde okunur', async () => {
    const { s, d, match, option } = await proposed()
    await expect(asSystem(() => s.decisions.accept(ctx, d.id, { optionId: option, nonce: NONCE, assertion: ASSERTION } as never, match))).rejects.toMatchObject({ status: 422, code: 'assertion_invalid' })
    expect(count('decision', "status = 'proposed'")).toBe(1)
  })

  it('yerini almada kimlik koşulu karar işleminde okunur', async () => {
    const { s, d, match, option } = await proposed()
    await asSystem(() => s.decisions.accept(ctx, d.id, { optionId: option } as never, match))
    const next = { title: 'Yeni', context: 'gerekçe', options: [{ label: 'a', summary: '' }, { label: 'b', summary: '' }], nonce: NONCE, assertion: ASSERTION }
    await expect(asSystem(() => s.decisions.supersede(ctx, d.id, next as never, { id: d.id, rowVersion: match.rowVersion + 1 }))).rejects.toMatchObject({ status: 422, code: 'assertion_invalid' })
    expect(count('decision')).toBe(1)
  })

  it('kabul ve yerini alma, akışta önceki COMMIT olsa da yetkiyi yeniden okur', async () => {
    const { s, d, match, option } = await proposed()
    const lapsed = (fn: () => Promise<unknown>): Promise<unknown> =>
      runInContext(null, async () => {
        declareAuthority({ kind: 'recheck', caller: 'ceo', run: async () => { throw new AppError(401, 'unauthenticated', 'Unauthenticated', 'x') } })
        w!.env.adb.externalEffect()
        return await fn()
      }).then(() => 'ok', (e: unknown) => (e as AppError).code)
    expect(await lapsed(() => s.decisions.accept(ctx, d.id, { optionId: option } as never, match))).toBe('unauthenticated')
    expect(count('decision', "status = 'proposed'")).toBe(1)
    await asSystem(() => s.decisions.accept(ctx, d.id, { optionId: option } as never, match))
    const next = { title: 'Yeni', context: 'gerekçe', options: [{ label: 'a', summary: '' }, { label: 'b', summary: '' }] }
    expect(await lapsed(() => s.decisions.supersede(ctx, d.id, next as never, { id: d.id, rowVersion: match.rowVersion + 1 }))).toBe('unauthenticated')
    expect(count('decision')).toBe(1)
  })
})

describe('zincir doğrulaması', () => {
  it('eşzamanlı iki çağrı tek koşuya katılır; başarısız koşu bırakılır', async () => {
    const { s } = await setup()
    const exec = vi.fn(() => Promise.reject(new Error('yok')))
    Reflect.set(s.misc, 'exec', exec)
    const both = await asSystem(() => Promise.allSettled([s.misc.verify(), s.misc.verify()]))
    expect(both.map((r) => r.status)).toEqual(['rejected', 'rejected'])
    expect(exec).toHaveBeenCalledTimes(1)
    await expect(asSystem(() => s.misc.verify())).rejects.toMatchObject({ status: 503 })
    expect(exec).toHaveBeenCalledTimes(2)
  })
})

describe('tek işlem sarmalları', () => {
  it('10 eşzamanlı init: tek proje, iki plan belgesi', async () => {
    const env = (w = await workEnv())
    const input = { code: 'IN', title: 'Açılış', startDate: '2026-01-01', targetDate: '2026-12-31', withPlanDocs: true }
    const res = await Promise.allSettled(Array.from({ length: 10 }, () => asSystem(() => env.env.services.capture.init(ctx, input as never))))
    expect(res.map((r) => r.status)).toEqual(Array(10).fill('fulfilled'))
    expect(count('project', "code = 'IN'")).toBe(1)
    expect(count('document')).toBe(2)
  })

  it('10 eşzamanlı plans.ensure: iki plan belgesi', async () => {
    const { p, s } = await setup()
    const res = await Promise.allSettled(Array.from({ length: 10 }, () => asSystem(() => s.plans.ensure(ctx, p.id))))
    expect(res.map((r) => r.status)).toEqual(Array(10).fill('fulfilled'))
    expect(count('document')).toBe(2)
  })
})

describe('Y11, Y19, Y21 dosya', () => {
  async function files() {
    const env = (w = await b3Env())
    const p = await env.project('SR')
    const svc = env.env.services.files
    const sha = createHash('sha256').update(JPEG).digest('hex')
    const path = svc.store.path(sha)
    const upload = (project: string) => asSystem(() => svc.upload(ctx, { data: JPEG, name: 'a.jpg', kind: 'attachment', project }))
    return { env, p, svc, sha, path, upload }
  }

  it('bayt bırakma başarısız olursa hata günlüğe yazılır, yüklemenin kendi hatası döner', async () => {
    const { p, svc, sha, upload } = await files()
    w!.env.db.exec("CREATE TRIGGER t_dosya BEFORE INSERT ON file BEGIN SELECT RAISE(ABORT, 'deneme'); END")
    const err = new Error('okunamadı')
    vi.spyOn(svc as never as { isUsed: (s: string) => Promise<boolean> }, 'isUsed').mockRejectedValueOnce(err)
    const log = vi.spyOn(svc['d'].logger, 'error')
    await expect(upload(p.id)).rejects.toThrow('deneme')
    expect(log).toHaveBeenCalledWith({ err, sha }, 'sahipsiz dosya baytı silinemedi')
  })

  it('aynı bayt: yükleme geri alınırken gelen ikinci tutma baytı korur', async () => {
    const { p, svc, sha, path, upload } = await files()
    w!.env.db.exec("CREATE TRIGGER t_dosya BEFORE INSERT ON file BEGIN SELECT RAISE(ABORT, 'deneme'); END")
    vi.spyOn(svc as never as { isUsed: (s: string) => Promise<boolean> }, 'isUsed').mockImplementationOnce(async () => {
      svc.store.hold(sha)
      return false
    })
    await expect(upload(p.id)).rejects.toBeDefined()
    expect(existsSync(path)).toBe(true)
  })

  it('bayt diskte değilse satır yazılmaz', async () => {
    const { p, path, upload } = await files()
    const lock = holdLock(w!.env.path)
    // eslint-disable-next-line tabtab/promise-handled -- bilerek başlatılır, sonra beklenir
    const pending = later(() => upload(p.id)).then(() => null, (e: unknown) => e)
    await until(() => existsSync(path) && queued(w!.env.adb) >= 1)
    unlinkSync(path)
    lock.release()
    expect(await pending).toMatchObject({ status: 503 })
    expect(count('file')).toBe(0)
  })

  it('yükleme beklerken arşivlenen projeye satır yazılmaz', async () => {
    const { p, upload } = await files()
    const lock = holdLock(w!.env.path)
    // eslint-disable-next-line tabtab/promise-handled -- bilerek başlatılır, sonra beklenir
    const pending = later(() => upload(p.id)).then(() => null, (e: unknown) => e)
    await until(() => queued(w!.env.adb) === 1)
    lock.sql('UPDATE project SET archived_at = ? WHERE id = ?', NOW, p.id)
    lock.release()
    expect(await pending).toMatchObject({ code: 'rule_violation' })
    expect(count('file')).toBe(0)
  })
})

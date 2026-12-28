import { createHash } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FileService } from '../../src/files/service.js'
import { FileStore } from '../../src/files/store.js'
import { b3Env, JPEG, PNG, type B3Env } from './env.js'
import { asSystem } from '../helpers.js'

const linkMode = vi.hoisted(() => ({ fail: null as string | null }))
vi.mock('node:fs/promises', async (orig) => {
  const actual = await orig<typeof import('node:fs/promises')>()
  return { ...actual, link: async (...a: Parameters<typeof actual.link>) => (linkMode.fail ? Promise.reject(Object.assign(new Error('link yok'), { code: linkMode.fail })) : actual.link(...a)) }
})

// CB-5: başarısız yüklemenin bu çağrının yarattığı baytı silinir; başka satırın/uçuştaki isteğin/sahipsiz baytı ASLA silinmez.
let w: B3Env
afterEach(async () => {
  vi.restoreAllMocks()
  linkMode.fail = null
  await w?.close()
})

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
const pathOf = (b: Buffer): string => join(w.filesDir, sha(b).slice(0, 2), sha(b))
const archive = (id: string): void => void w.env.db.prepare('UPDATE project SET archived_at = ? WHERE id = ?').run('2026-01-01T00:00:00.000Z', id)
const tmps = (): string[] => readdirSync(join(w.filesDir, sha(PNG).slice(0, 2)), { withFileTypes: true }).filter((e) => e.name.endsWith('.tmp')).map((e) => e.name)

/** put gerçekten çalışır, sonra `hook` (ör. projeyi arşivle) çalışır: satır yazımı başarısız olur. */
function afterPut(hook: (n: number) => Promise<void> | void): void {
  const orig = FileStore.prototype.put
  let n = 0
  vi.spyOn(FileStore.prototype, 'put').mockImplementation(async function (this: FileStore, ...a: Parameters<FileStore['put']>) {
    const i = ++n
    const r = await orig.apply(this, a)
    await hook(i)
    return r
  })
}

describe('FileStore.put: created', () => {
  it('ilk yazan created=true, ikinci false; geçici dosya kalmaz; baytlar bozulmaz', async () => {
    w = await b3Env()
    const store = new FileStore(w.filesDir)
    const r1 = await store.put(sha(PNG), PNG)
    const r2 = await store.put(sha(PNG), PNG)
    expect([r1.created, r2.created]).toEqual([true, false])
    expect(tmps()).toEqual([])
    expect(store.has(sha(PNG))).toBe(true)
  })

  it('eşzamanlı iki put: tam biri created=true', async () => {
    w = await b3Env()
    const store = new FileStore(w.filesDir)
    const rs = await Promise.all([store.put(sha(PNG), PNG), store.put(sha(PNG), PNG), store.put(sha(PNG), PNG)])
    expect(rs.filter((r) => r.created)).toHaveLength(1)
    expect(tmps()).toEqual([])
    expect(existsSync(pathOf(PNG))).toBe(true)
  })

  it('link desteklenmiyorsa (EPERM/ENOTSUP/EXDEV): bayt yine yazılır, created=false (bilinmeyen = oluşturmadı), tmp kalmaz', async () => {
    w = await b3Env()
    const store = new FileStore(w.filesDir)
    for (const [code, b] of [['EPERM', PNG], ['ENOTSUP', JPEG], ['EXDEV', Buffer.concat([PNG, Buffer.from('q')])]] as const) {
      linkMode.fail = code
      const r = await store.put(sha(b), b)
      expect([code, r.created]).toEqual([code, false])
      expect(existsSync(pathOf(b))).toBe(true)
    }
    // tanınmayan hata yutulmaz
    linkMode.fail = 'EIO'
    await expect(store.put(sha(Buffer.from('zz')), Buffer.from('zz'))).rejects.toThrow()
    linkMode.fail = null
    expect(tmps()).toEqual([])
  })
})

describe('başarısız yükleme', () => {
  it('upload: satır yazılamazsa bu çağrının yarattığı bayt silinir', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    afterPut(() => archive(p.id))
    const r = await w.upload('/files', { name: 'a.png', data: PNG }, { projectId: p.id })
    expect(r.statusCode).toBeGreaterThanOrEqual(400)
    expect(existsSync(pathOf(PNG))).toBe(false)
    expect(w.env.db.prepare('SELECT COUNT(*) c FROM file').get()).toEqual({ c: 0 })
  })

  it('başka satır aynı özeti kullanıyorsa bayt kalır', async () => {
    w = await b3Env()
    const a = await w.project('SR')
    const b = await w.project('SB')
    expect((await w.upload('/files', { name: 'a.png', data: PNG }, { projectId: b.id })).statusCode).toBe(201)
    afterPut(() => archive(a.id))
    expect((await w.upload('/files', { name: 'a.png', data: PNG }, { projectId: a.id })).statusCode).toBeGreaterThanOrEqual(400)
    expect(existsSync(pathOf(PNG))).toBe(true)
    expect((await w.ceo('GET', `/files/${sha(PNG)}`)).statusCode).toBe(200)
  })

  it('mevcut sahipsiz bayt (bu istek yaratmadı) silinmez', async () => {
    w = await b3Env()
    const a = await w.project('SR')
    await new FileStore(w.filesDir).put(sha(PNG), PNG) // satırsız, önceden var
    afterPut(() => archive(a.id))
    expect((await w.upload('/files', { name: 'a.png', data: PNG }, { projectId: a.id })).statusCode).toBeGreaterThanOrEqual(400)
    expect(existsSync(pathOf(PNG))).toBe(true)
  })

  it('iki eşzamanlı yükleme: yaratan düşer, diğeri uçuştayken bayt silinmez; diğerinin indirmesi 200', async () => {
    w = await b3Env()
    const a = await w.project('SR')
    const b = await w.project('SB')
    let secondStarted!: () => void
    const second = new Promise<void>((r) => (secondStarted = r))
    let firstFailed!: () => void
    const first = new Promise<void>((r) => (firstFailed = r))
    const orig = FileStore.prototype.put
    let n = 0
    vi.spyOn(FileStore.prototype, 'put').mockImplementation(async function (this: FileStore, ...args: Parameters<FileStore['put']>) {
      const i = ++n
      if (i === 2) secondStarted()
      const r = await orig.apply(this, args)
      if (i === 1) {
        await second // ikinci istek put'a girdi (sayaç 2)
        archive(a.id)
      } else await first // ikinci, birincinin düşmesini bekler
      return r
    })
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const up1 = w.upload('/files', { name: 'a.png', data: PNG }, { projectId: a.id })
    const r1 = await Promise.race([up1, new Promise<null>((r) => setTimeout(() => r(null), 50))])
    expect(r1).toBeNull() // ikinci başlayana dek bekliyor
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const up2 = w.upload('/files', { name: 'a.png', data: PNG }, { projectId: b.id })
    const res1 = await up1
    expect(res1.statusCode).toBeGreaterThanOrEqual(400)
    expect(existsSync(pathOf(PNG))).toBe(true) // ikincisi uçuşta: silinmedi
    firstFailed()
    const res2 = await up2
    expect(res2.statusCode, res2.body).toBe(201)
    expect(existsSync(pathOf(PNG))).toBe(true)
    const g = await w.ceo('GET', `/files/${sha(PNG)}`)
    expect(g.statusCode).toBe(200)
    expect(g.rawPayload.equals(PNG)).toBe(true)
  })

  it('logo: satır/güncelleme başarısızsa bayt silinir; mevcut logo satırının baytı kalır', async () => {
    w = await b3Env()
    const a = await w.project('SR')
    expect((await w.upload(`/projects/${a.id}/logo`, { name: 'l.png', data: PNG })).statusCode).toBe(200)
    const b = await w.project('SB')
    afterPut((i) => (i === 1 ? archive(b.id) : undefined))
    expect((await w.upload(`/projects/${b.id}/logo`, { name: 'l.jpg', data: JPEG })).statusCode).toBeGreaterThanOrEqual(400)
    expect(existsSync(pathOf(JPEG))).toBe(false)
    expect(existsSync(pathOf(PNG))).toBe(true)
  })

  it('ingest: satır yazılamazsa bayt silinir, hata fırlar; başarıda bayt kalır', async () => {
    w = await b3Env()
    const a = await w.project('SR')
    await w.upload('/files', { name: 'x.png', data: PNG }, { projectId: a.id })
    const seen: FileService[] = []
    const find = FileService.prototype.find
    vi.spyOn(FileService.prototype, 'find').mockImplementation(function (this: FileService, ...args: Parameters<FileService['find']>) {
      seen.push(this)
      return find.apply(this, args)
    })
    await w.ceo('GET', `/files/${sha(PNG)}`)
    const svc = seen[0]
    expect(svc).toBeDefined()
    const ok = await asSystem(() => svc!.ingest({ data: JPEG, name: 'j.jpg', project: a.id, createdBy: 'import' }))
    expect(ok.sha).toBe(sha(JPEG))
    expect(existsSync(pathOf(JPEG))).toBe(true)
    const other = Buffer.concat([PNG, Buffer.from('zz')])
    afterPut(() => archive(a.id))
    await expect(asSystem(() => svc!.ingest({ data: other, name: 'o.png', project: a.id, createdBy: 'import' }))).rejects.toBeDefined()
    expect(existsSync(pathOf(other))).toBe(false)
    expect(existsSync(pathOf(JPEG))).toBe(true)
  })
})

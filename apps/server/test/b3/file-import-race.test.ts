import { createHash } from 'node:crypto'
import { copyFileSync, readdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AuditService } from '../../src/audit/service.js'
import { FileStore } from '../../src/files/store.js'
import { ACTOR, exportTo, pair, seed, type Pair, type Seed } from '../transfer/fixture.js'
import { JPEG, PNG } from './env.js'
import { asSystem } from '../helpers.js'

// Yükleme ile paket içe aktarma aynı FileStore sayacını paylaşır (veri kaybı yarışı): kimse, başkasının tuttuğu/satırı olan baytı silmez.
let p: Pair
afterEach(async () => {
  vi.restoreAllMocks()
  await p?.close()
})

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
const gate = (): { wait: Promise<void>; open: () => void } => {
  let open!: () => void
  const wait = new Promise<void>((r) => (open = r))
  return { wait, open }
}
let n = 0
const prepare = async (path: string) => {
  const dest = `${p.dir}/up-${++n}.bin`
  copyFileSync(path, dest)
  return asSystem(() => p.dst.env.services.transfer.prepareImport(dest, undefined))
}
const store = (): FileStore => p.dst.env.services.files.store
const download = async (b: Buffer) => (await p.dst.ceo('GET', `/files/${sha(b)}`)).statusCode
/** Yalnız içe aktarmanın denetim satırı patlar (COMMIT öncesi): ROLLBACK + temizlik yolu. */
function breakImport(): void {
  const orig = AuditService.prototype.appendAsync
  vi.spyOn(AuditService.prototype, 'appendAsync').mockImplementation(async function (this: AuditService, ...a: Parameters<AuditService['appendAsync']>) {
    if (a[0].action === 'importBundle') throw new Error('içe aktarma kasten bozuldu')
    return orig.apply(this, a)
  })
}
const archive = (id: string): void => void p.dst.env.db.prepare('UPDATE project SET archived_at = ? WHERE id = ?').run('2026-01-01T00:00:00.000Z', id)

/** Yükleme: bayt yazılır (gerçek put), sonra `gate` açılana dek satır yazımı bekler. */
function pauseUploadAfterPut(g: { wait: Promise<void> }, hit: { open: () => void }): void {
  const orig = FileStore.prototype.put
  vi.spyOn(FileStore.prototype, 'put').mockImplementation(async function (this: FileStore, ...a: Parameters<FileStore['put']>) {
    const r = await orig.apply(this, a)
    hit.open()
    await g.wait
    return r
  })
}

describe('yükleme x içe aktarma yarışı', () => {
  it('içe aktarma tutarken yükleme başarısız olur: bayt kalır, içe aktarılan satır 200 indirir', async () => {
    p = await pair()
    const s: Seed = await seed(p.src)
    expect((await p.src.upload('/files', { name: 'b.jpg', data: JPEG }, { projectId: s.project.id as string })).statusCode).toBe(201)
    const path = await exportTo(p.src, p.dir, [s.project.id as string])
    const dstProj = await p.dst.project('DD')
    const sess = await prepare(path)

    const upGate = gate()
    const upPut = gate()
    pauseUploadAfterPut(upGate, upPut)
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const up = p.dst.upload('/files', { name: 'a.png', data: PNG }, { projectId: dstProj.id })
    await upPut.wait
    archive(dstProj.id) // satır yazımı artık başarısız olur
    // yüklemenin baytı yazıldı (created=true), satır yazımı bekliyor

    // içe aktarma: PNG `has` -> yeniden kullan; JPEG yayımlanırken durur (hâlâ tutuyor, COMMIT öncesi)
    const impGate = gate()
    const impAt = gate()
    const origPub = FileStore.prototype.publishFile
    vi.spyOn(FileStore.prototype, 'publishFile').mockImplementation(async function (this: FileStore, ...a: Parameters<FileStore['publishFile']>) {
      impAt.open()
      await impGate.wait
      return origPub.apply(this, a)
    })
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const imp = asSystem(() => p.dst.env.services.transfer.applyNow(sess, [], { dryRun: false, confirmMerge: true }, ACTOR))
    await impAt.wait

    upGate.open() // yükleme arşivli projeden dolayı başarısız olur ve bırakır
    expect((await up).statusCode).toBeGreaterThanOrEqual(400)
    expect(store().has(sha(PNG))).toBe(true) // içe aktarma tutuyor: bayt silinmedi

    impGate.open()
    const res = await imp
    expect(res.filter((r) => r.status === 'failed'), JSON.stringify(res)).toEqual([])
    expect(await download(PNG)).toBe(200)
    expect(await download(JPEG)).toBe(200)
    expect(store().heldCount()).toBe(0)
  })

  it('içe aktarma başarısız: aynı baytın yüklemesi uçuşta -> bayt kalır, yükleme satırı 200 indirir', async () => {
    p = await pair()
    const s = await seed(p.src)
    const path = await exportTo(p.src, p.dir, [s.project.id as string])
    const dstProj = await p.dst.project('DD')
    const sess = await prepare(path)
    breakImport()
    // içe aktarma baytı yaratır (link), sonra durur
    const impGate = gate()
    const impAt = gate()
    const origPub = FileStore.prototype.publishFile
    vi.spyOn(FileStore.prototype, 'publishFile').mockImplementation(async function (this: FileStore, ...a: Parameters<FileStore['publishFile']>) {
      const r = await origPub.apply(this, a)
      expect(r.created).toBe(true)
      impAt.open()
      await impGate.wait
      return r
    })
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const imp = asSystem(() => p.dst.env.services.transfer.applyNow(sess, [], { dryRun: false, confirmMerge: true }, ACTOR))
    await impAt.wait

    const upGate = gate()
    const upPut = gate()
    pauseUploadAfterPut(upGate, upPut)
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const up = p.dst.upload('/files', { name: 'a.png', data: PNG }, { projectId: dstProj.id })
    await upPut.wait // yükleme uçuşta (sayaç 2)

    impGate.open()
    const res = await imp
    expect(res.some((r) => r.status === 'failed')).toBe(true)
    expect(store().has(sha(PNG))).toBe(true) // uçuştaki yükleme tutuyor
    upGate.open()
    expect((await up).statusCode).toBe(201)
    expect(await download(PNG)).toBe(200)
    expect(store().heldCount()).toBe(0)
  })

  it('içe aktarma başarısız: yükleme bu arada satırını yazmış -> bayt kalır, 200', async () => {
    p = await pair()
    const s = await seed(p.src)
    const path = await exportTo(p.src, p.dir, [s.project.id as string])
    const dstProj = await p.dst.project('DD')
    const sess = await prepare(path)
    breakImport()
    const impGate = gate()
    const impAt = gate()
    const origPub = FileStore.prototype.publishFile
    vi.spyOn(FileStore.prototype, 'publishFile').mockImplementation(async function (this: FileStore, ...a: Parameters<FileStore['publishFile']>) {
      const r = await origPub.apply(this, a)
      impAt.open()
      await impGate.wait
      return r
    })
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const imp = asSystem(() => p.dst.env.services.transfer.applyNow(sess, [], { dryRun: false, confirmMerge: true }, ACTOR))
    await impAt.wait
    expect((await p.dst.upload('/files', { name: 'a.png', data: PNG }, { projectId: dstProj.id })).statusCode).toBe(201) // satır var
    impGate.open()
    const res = await imp
    expect(res.some((r) => r.status === 'failed')).toBe(true)
    expect(await download(PNG)).toBe(200)
    expect(store().heldCount()).toBe(0)
  })

  it('içe aktarma tek başına başarısız: yarattığı bayt silinir (eskisi gibi)', async () => {
    p = await pair()
    const s = await seed(p.src)
    const path = await exportTo(p.src, p.dir, [s.project.id as string])
    const sess = await prepare(path)
    breakImport()
    const res = await asSystem(() => p.dst.env.services.transfer.applyNow(sess, [], { dryRun: false, confirmMerge: true }, ACTOR))
    expect(res.some((r) => r.status === 'failed')).toBe(true)
    expect(store().has(sha(PNG))).toBe(false)
    expect(store().heldCount()).toBe(0)
  })

  it('başarılı içe aktarma: bayt iner, geçici dosya kalmaz', async () => {
    p = await pair()
    const s = await seed(p.src)
    const path = await exportTo(p.src, p.dir, [s.project.id as string])
    const sess = await prepare(path)
    const res = await asSystem(() => p.dst.env.services.transfer.applyNow(sess, [], { dryRun: false, confirmMerge: true }, ACTOR))
    expect(res.some((r) => r.status === 'applied')).toBe(true)
    expect(await download(PNG)).toBe(200)
    expect(readdirSync(dirname(store().path(sha(PNG))))).toEqual([sha(PNG)])
    expect(store().heldCount()).toBe(0)
  })

  it('kuru çalıştırma hiçbir şey yazmaz ve sayaç boşalır', async () => {
    p = await pair()
    const s = await seed(p.src)
    const path = await exportTo(p.src, p.dir, [s.project.id as string])
    const sess = await prepare(path)
    await asSystem(() => p.dst.env.services.transfer.applyNow(sess, [], { dryRun: true, confirmMerge: true }, ACTOR))
    expect(store().has(sha(PNG))).toBe(false)
    expect(store().heldCount()).toBe(0)
  })
})

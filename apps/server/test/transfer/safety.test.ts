import { copyFileSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { TransferService } from '../../src/transfer/service.js'
import { ZipReader, ZipWriter } from '../../src/transfer/zip.js'
import { decryptFile, encryptFile, isEncrypted, MAGIC } from '../../src/transfer/seal.js'
import { ACTOR, exportTo, pair, rezip, seed, sha, streamOf, type Pair, type Seed } from './fixture.js'
import { asSystem } from '../helpers.js'

let p: Pair
afterEach(async () => p?.close())

let n = 0
const up = (path: string): string => {
  const dest = `${p.dir}/u-${++n}.bin`
  copyFileSync(path, dest)
  return dest
}
const prep = (path: string, pass?: string) => asSystem(() => p.dst.env.services.transfer.prepareImport(up(path), pass))

describe('taşıma paketi: şifreleme', { timeout: 180_000 }, () => {
  it('doğru parola açar, yanlış parola wrong_passphrase, parola yoksa passphrase_required; şifreli dosya düz zip değildir', async () => {
    p = await pair()
    const s = await seed(p.src)
    const path = await exportTo(p.src, p.dir, [s.project.id as string], 'dogru-parola-1')
    expect(await isEncrypted(path)).toBe(true)
    expect(readFileSync(path).subarray(0, MAGIC.length).equals(MAGIC)).toBe(true)
    // düz metin sızıntısı yok: proje başlığı şifreli dosyada geçmez
    expect(readFileSync(path).toString('latin1')).not.toContain('Birinci iş')
    await expect(prep(path)).rejects.toMatchObject({ code: 'passphrase_required' })
    await expect(prep(path, 'yanlis-parola-1')).rejects.toMatchObject({ code: 'wrong_passphrase' })
    const ok = await prep(path, 'dogru-parola-1')
    expect(ok.analysis.groups).toHaveLength(1)
    // reddedilen yüklemeler geçici dosya bırakmaz
    expect(existsSync(`${p.dir}/u-1.bin`)).toBe(false)
    expect(existsSync(`${p.dir}/u-2.bin`)).toBe(false)
  })

  it('kesilmiş ya da değiştirilmiş şifreli dosya reddedilir', async () => {
    p = await pair()
    const plain = `${p.dir}/plain.bin`
    writeFileSync(plain, Buffer.alloc(300_000, 7))
    const enc = `${p.dir}/enc.bin`
    await encryptFile(plain, enc, 'parola-12345')
    await decryptFile(enc, `${p.dir}/dec.bin`, 'parola-12345')
    expect(readFileSync(`${p.dir}/dec.bin`).equals(readFileSync(plain))).toBe(true)
    const buf = readFileSync(enc)
    writeFileSync(`${p.dir}/trunc.bin`, buf.subarray(0, buf.length - 70_000)) // son parçalar yok
    await expect(decryptFile(`${p.dir}/trunc.bin`, `${p.dir}/x.bin`, 'parola-12345')).rejects.toMatchObject({ code: 'corrupt' })
    const flip = Buffer.from(buf)
    flip[buf.length - 100] ^= 0xff
    writeFileSync(`${p.dir}/flip.bin`, flip)
    await expect(decryptFile(`${p.dir}/flip.bin`, `${p.dir}/x.bin`, 'parola-12345')).rejects.toMatchObject({ code: 'corrupt' })
    // boş içerik
    writeFileSync(`${p.dir}/empty.bin`, '')
    await encryptFile(`${p.dir}/empty.bin`, `${p.dir}/empty.enc`, 'parola-12345')
    await decryptFile(`${p.dir}/empty.enc`, `${p.dir}/empty.dec`, 'parola-12345')
    expect(statSync(`${p.dir}/empty.dec`).size).toBe(0)
  })
})

describe('taşıma paketi: bütünlük ve sürüm', { timeout: 180_000 }, () => {
  let s: Seed
  const base = async (): Promise<string> => {
    p = await pair()
    s = await seed(p.src)
    return exportTo(p.src, p.dir, [s.project.id as string])
  }
  const withManifest = (path: string, out: string, f: (m: Record<string, unknown>) => void): Promise<string> =>
    rezip(path, out, (name, data) => {
      if (name !== 'manifest.json') return undefined
      const m = JSON.parse(data.toString('utf8')) as Record<string, unknown>
      f(m)
      return Buffer.from(JSON.stringify(m))
    })

  it('girdi içeriği değişirse sha256 uyuşmazlığı reddedilir (manifest özeti eski kalır)', async () => {
    const path = await base()
    const bad = await rezip(path, `${p.dir}/bad.tabtab`, (name, data) => (name === 'records/issue.jsonl' ? Buffer.from(data.toString('utf8').replace('Birinci iş', 'Kurcalandı!')) : undefined))
    await expect(prep(bad)).rejects.toMatchObject({ code: 'sha_mismatch' })
    // dosya baytı kurcalama
    const sha1 = s.fileSha
    const bad2 = await rezip(path, `${p.dir}/bad2.tabtab`, (name, data) => (name === `files/${sha1}` ? Buffer.concat([data, Buffer.from('x')]) : undefined))
    await expect(prep(bad2)).rejects.toMatchObject({ code: 'sha_mismatch' })
  })

  it('manifestte olmayan girdi, izinsiz ad ve eksik girdi reddedilir', async () => {
    const path = await base()
    const extra = await rezip(path, `${p.dir}/extra.tabtab`, () => undefined, { 'records/ceo_user.jsonl': Buffer.from('{}\n') })
    await expect(prep(extra)).rejects.toMatchObject({ code: 'unexpected_entry' })
    const weird = await rezip(path, `${p.dir}/weird.tabtab`, () => undefined, { '../evil.sh': Buffer.from('x') })
    await expect(prep(weird)).rejects.toMatchObject({ code: 'unexpected_entry' })
    const missing = await rezip(path, `${p.dir}/missing.tabtab`, (name) => (name === 'records/comment.jsonl' ? null : undefined))
    await expect(prep(missing)).rejects.toMatchObject({ code: 'missing_entry' })
  })

  it('daha yeni şema ve daha yeni biçim açık iletiyle reddedilir; paket olmayan dosya not_a_bundle', async () => {
    const path = await base()
    const newer = await withManifest(path, `${p.dir}/newer.tabtab`, (m) => {
      m.schemaLevel = 99999
      m.schemaTag = '99999_gelecek'
    })
    await expect(prep(newer)).rejects.toMatchObject({ code: 'newer_schema', message: expect.stringContaining('güncelleyin') })
    const fmt = await withManifest(path, `${p.dir}/fmt.tabtab`, (m) => {
      m.formatVersion = 2
    })
    await expect(prep(fmt)).rejects.toMatchObject({ code: 'newer_format' })
    writeFileSync(`${p.dir}/not.txt`, 'merhaba dünya, bu bir zip değil '.repeat(10))
    await expect(prep(`${p.dir}/not.txt`)).rejects.toMatchObject({ code: 'not_a_bundle' })
  })

  it('eski şemalı paket: kod içi yükselticiler uygulanır, analiz "older" der', async () => {
    const path = await base()
    const older = await withManifest(path, `${p.dir}/older.tabtab`, (m) => {
      m.schemaLevel = 2900
      m.schemaTag = '2900_weekly_digest'
    })
    const d = (p.dst.env.services.transfer as unknown as { d: ConstructorParameters<typeof TransferService>[0] }).d
    const svc = new TransferService({ ...d, upgraders: [{ below: 3100, upgrade: (t, r) => (t === 'issue' ? { ...r, title: `${String(r.title)} (yükseltildi)` } : r) }] })
    const sess = await asSystem(() => svc.prepareImport(up(older), undefined))
    expect(sess.analysis.schema).toMatchObject({ bundle: 2900, status: 'older' })
    expect(sess.analysis.warnings.join(' ')).toMatch(/eski şema/)
    const res = await asSystem(() => svc.applyNow(sess, [], { dryRun: false, confirmMerge: false }, ACTOR))
    expect(res.every((r) => r.status === 'applied'), JSON.stringify(res)).toBe(true)
    expect(p.dst.env.db.prepare("SELECT title FROM issue WHERE id = ?").get(s.issue.id)).toEqual({ title: 'Birinci iş (yükseltildi)' })
  })

  it('imza gövde özeti tutmayan paket (spec sürümü kurcalanmış) reddedilir', async () => {
    const path = await base()
    // spec gövdesini değiştir, manifest özetini de güncelle: yalnız gövde↔özet denetimi yakalar
    const z = await ZipReader.open(path)
    const text = (await z.read('records/spec_version.jsonl')).toString('utf8')
    const tampered = Buffer.from(text.replace(/"body":"/, '"body":"KURCALANDI '))
    const fixed = await withManifestEntries(path, `${p.dir}/hash.tabtab`, { 'records/spec_version.jsonl': tampered })
    await expect(prep(fixed)).rejects.toMatchObject({ code: 'integrity' })
  })

  it('izinsiz dosya türü: proje atlanır değil BAŞARISIZ olur, veritabanı ve depo değişmez', async () => {
    const path = await base()
    const exe = Buffer.concat([Buffer.from('MZ', 'latin1'), Buffer.alloc(200, 1)])
    const exeSha = sha(exe)
    const z = await ZipReader.open(path)
    const files = (await z.read('records/file.jsonl')).toString('utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>)
    files[0]!.sha256 = exeSha
    files[0]!.name = 'logo.png'
    const out = await withManifestEntries(path, `${p.dir}/exe.tabtab`, { 'records/file.jsonl': Buffer.from(`${files.map((f) => JSON.stringify(f)).join('\n')}\n`), [`files/${exeSha}`]: exe }, [`files/${s.fileSha}`])
    const sess = await prep(out)
    const before = p.dst.env.db.prepare('SELECT (SELECT COUNT(*) FROM project) a, (SELECT COUNT(*) FROM issue) b, (SELECT COUNT(*) FROM file) c').get()
    const res = await asSystem(() => p.dst.env.services.transfer.applyNow(sess, [], { dryRun: false, confirmMerge: false }, ACTOR))
    const bad = res.find((r) => r.id === s.project.id)!
    expect(bad.status).toBe('failed')
    expect(bad.error).toMatch(/tür|reddedildi/)
    expect(p.dst.env.db.prepare('SELECT (SELECT COUNT(*) FROM project) a, (SELECT COUNT(*) FROM issue) b, (SELECT COUNT(*) FROM file) c').get()).toEqual(before)
    expect(p.dst.env.services.files.store.has(exeSha)).toBe(false)
  })

  async function withManifestEntries(path: string, out: string, replace: Record<string, Buffer>, drop: string[] = []): Promise<string> {
    const manifest: { entries: Record<string, { sha256: string; size: number }> } & Record<string, unknown> = JSON.parse((await (await ZipReader.open(path)).read('manifest.json')).toString('utf8'))
    for (const [k, v] of Object.entries(replace)) manifest.entries[k] = { sha256: sha(v), size: v.length }
    for (const d of drop) delete manifest.entries[d]
    const zr = await ZipReader.open(path)
    return rezip(path, out, (name) => (name === 'manifest.json' ? Buffer.from(JSON.stringify(manifest)) : drop.includes(name) ? null : replace[name]), Object.fromEntries(Object.entries(replace).filter(([k]) => !zr.has(k))))
  }
})

describe('taşıma paketi: büyük dosya akışı', () => {
  it('160 MiB sanal dosya zip yazıcı/okuyucudan bellekte tutulmadan akar; özet ve boyut tutar', async () => {
    p = await pair()
    const chunk = Buffer.alloc(1024 * 1024, 0xab)
    const total = 160
    let peak = 0
    const base = process.memoryUsage().arrayBuffers
    async function* gen(): AsyncGenerator<Buffer> {
      for (let i = 0; i < total; i++) {
        peak = Math.max(peak, process.memoryUsage().arrayBuffers - base)
        yield chunk
      }
    }
    const path = `${p.dir}/big.zip`
    const w = new ZipWriter(path)
    const r = await w.addStream('files/big', streamOf(gen()))
    await w.addBuffer('manifest.json', Buffer.from('{}'))
    await w.close()
    expect(r.size).toBe(total * chunk.length)
    expect(peak).toBeLessThan(120 * 1024 * 1024)
    const z = await ZipReader.open(path)
    let readPeak = 0
    let size = 0
    const { createHash } = await import('node:crypto')
    const h = createHash('sha256')
    for await (const c of await z.stream('files/big')) {
      size += (c as Buffer).length
      h.update(c as Buffer)
      readPeak = Math.max(readPeak, process.memoryUsage().arrayBuffers - base)
    }
    expect(size).toBe(total * chunk.length)
    expect(h.digest('hex')).toBe(r.sha256)
    expect(readPeak).toBeLessThan(120 * 1024 * 1024)
    // girdi büyüklük sınırı: küçük `read` sınırı büyük girdiyi belleğe almaz
    await expect(z.read('files/big', 1024)).rejects.toMatchObject({ code: 'zip_bomb' })
  }, 120_000)
})

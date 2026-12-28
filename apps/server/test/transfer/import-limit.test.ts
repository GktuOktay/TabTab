import { asyncOf } from '../../src/db/async.js'
import { asSystem } from '../helpers.js'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { body, etagOf, type Json } from '../records/env.js'
import { TransferError } from '../../src/transfer/bundle.js'
import { loadRows, openBundle } from '../../src/transfer/importer.js'
import { ZipError, ZipWriter } from '../../src/transfer/zip.js'
import { ACTOR, exportTo, pair, type Pair } from './fixture.js'

// Spec 0038 J-1: ifade hazırlama satırla büyümez; paket en çok 30.000 kayıt ve 100 MB kayıt verisi taşır.

const MAX_BYTES = 100 * 1024 * 1024
const dirs: string[] = []
let p: Pair | null = null
afterEach(async () => {
  await p?.close()
  p = null
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

async function packet(files: Record<string, string>): Promise<{ path: string; dir: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'tabtab-limit-'))
  dirs.push(dir)
  const path = join(dir, 'p.tabtab')
  const zip = new ZipWriter(path)
  const entries: Record<string, { sha256: string; size: number }> = {}
  for (const [name, text] of Object.entries(files)) entries[name] = await zip.addBuffer(name, Buffer.from(text))
  await zip.addBuffer('manifest.json', Buffer.from(JSON.stringify({ format: 'tabtab-bundle', formatVersion: 1, schemaLevel: 0, schemaTag: '', projects: [], entries })))
  await zip.close()
  return { path, dir }
}

async function load(path: string, dir: string): Promise<Awaited<ReturnType<typeof loadRows>>> {
  const h = await openBundle(path, { tmpDir: dir })
  try {
    return await loadRows(h, [])
  } finally {
    await h.cleanup()
  }
}

const lines = (n: number): string => '{"id":"x"}\n'.repeat(n)
/** Tam `bytes` uzunluğunda tek satır. */
const wide = (bytes: number): string => `{"id":"${'a'.repeat(bytes - 10)}"}\n`
const tooLarge = async (files: Record<string, string>): Promise<TransferError> => {
  const b = await packet(files)
  const e = await load(b.path, b.dir).then(
    () => null,
    (x: unknown) => x,
  )
  expect(e).toBeInstanceOf(TransferError)
  expect((e as TransferError).code).toBe('too_large')
  return e as TransferError
}
const WAY_OUT = 'Projeleri ayrı ayrı dışa aktarın; masanın tamamını yedek alıp geri yükleyerek taşıyın.'

/** Bir yanıt ve bir netleştirme: ikisi de içe aktarmada sayaçtan numara alır. */
async function answerAndClarify(w: Pair['src'], projectId: string): Promise<void> {
  for (const kind of ['answer', 'clarify'] as const) {
    const r = await w.ceo('POST', '/questions', { body: { projectId, title: 'Soru', body: 'b', options: [{ label: 'A', pros: 'x', cons: 'y' }, { label: 'B', pros: 'x', cons: 'y' }] } })
    expect(r.statusCode, r.body).toBe(201)
    const id = body<Json>(r).id as string
    const d = await w.ceo('GET', `/questions/${id}`)
    const done = kind === 'answer' ? await w.ceoMatch('POST', `/questions/${id}/answer`, etagOf(d), { optionId: body<Json>(d).options[0].id }) : await w.ceoMatch('POST', `/questions/${id}:clarify`, etagOf(d), { text: 'Açar mısın?' })
    expect(done.statusCode, done.body).toBe(200)
  }
}

describe('içe aktarma sınırı', { timeout: 120_000 }, () => {
  it('CB-1: db.prepare sayısı satır sayısıyla büyümez (new ve merge)', async () => {
    const counts: Array<{ fresh: number; merge: number }> = []
    for (const n of [3, 30]) {
      p = await pair()
      const projectId = (await p.src.project('SR')).id
      for (let i = 0; i < n; i++) expect((await p.src.ceo('POST', '/labels', { body: { projectId, name: `e${i}`, color: '#ff0000' } })).statusCode).toBe(201)
      for (let i = 0; i < n; i++) await answerAndClarify(p.src, projectId)
      const labels = (p.src.env.db.prepare('SELECT COUNT(*) c FROM label WHERE project_id = ?').get(projectId) as { c: number }).c
      const t = p.dst.env.services.transfer
      const session = await asSystem(async () => t.prepareImport(await exportTo(p.src, p.dir, [projectId], undefined, 'a.tabtab'), undefined))
      const spy = vi.spyOn(p.dst.env.db, 'prepare')
      // Async katman hazırlamayı kendi bağlı işleviyle yapar: o da sayılır.
      const layer = vi.spyOn((asyncOf(p.dst.env.db) as unknown as { raw: { prepare: (sql: string) => unknown } }).raw, 'prepare')
      const run = async (action: 'new' | 'merge'): Promise<number> => {
        spy.mockClear()
        layer.mockClear()
        const r = await asSystem(() => t.applyNow(session, [{ projectId, action, ...(action === 'new' ? { newCode: 'ZZ' } : {}) }], { dryRun: false, confirmMerge: true }, ACTOR))
        expect(r.map((x) => x.status), JSON.stringify(r)).toEqual(['applied'])
        expect(r[0]!.inserted.label).toBe(labels)
        expect([r[0]!.inserted.question_answer, r[0]!.inserted.question_clarification]).toEqual([n, n])
        return spy.mock.calls.length + layer.mock.calls.length
      }
      counts.push({ fresh: await run('new'), merge: await run('merge') })
      spy.mockRestore()
      layer.mockRestore()
      await p.close()
      p = null
    }
    expect(counts[1]).toEqual(counts[0])
  })

  it('CB-2: 30.000 kayıt kabul edilir', async () => {
    const b = await packet({ 'records/glossary_term.jsonl': lines(30_000) })
    expect((await load(b.path, b.dir)).get('glossary_term')).toHaveLength(30_000)
  })

  it('CB-2: fazla kayıt tüm dosyaların toplamıyla reddedilir', async () => {
    expect((await tooLarge({ 'records/glossary_term.jsonl': lines(30_001) })).message).toBe(`Paket içe aktarma sınırını aşıyor: 30.001 kayıt var, sınır 30.000. ${WAY_OUT}`)
    expect((await tooLarge({ 'records/glossary_term.jsonl': lines(30_000), 'records/label.jsonl': lines(11_200) })).message).toContain('41.200 kayıt var')
  })

  it('CB-2: 100 MB kabul edilir, 100 MB + 1 bayt reddedilir', async () => {
    const half = MAX_BYTES / 2
    const ok = await packet({ 'records/glossary_term.jsonl': wide(half), 'records/label.jsonl': wide(half) })
    expect((await load(ok.path, ok.dir)).size).toBe(2)
    const e = await tooLarge({ 'records/glossary_term.jsonl': wide(half), 'records/label.jsonl': wide(half + 1) })
    expect(e.message).toBe(`Paket içe aktarma sınırını aşıyor: 101 MB kayıt verisi var, sınır 100 MB. ${WAY_OUT}`)
  })

  it('CB-2: boş satırlar diziye bölünmeden geçilir', async () => {
    const b = await packet({ 'records/label.jsonl': '\n'.repeat(1_000_000) })
    const split = vi.spyOn(String.prototype, 'split')
    try {
      expect((await load(b.path, b.dir)).get('label')).toEqual([])
      expect(split.mock.contexts.filter((s) => String(s).length >= 1_000_000)).toHaveLength(0)
    } finally {
      split.mockRestore()
    }
  })

  it('CB-2: boyutunu küçük bildiren girdi açılmaz', async () => {
    const b = await packet({ 'records/label.jsonl': lines(1000) })
    const buf = await readFile(b.path)
    const central = buf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) // ilk merkezi dizin kaydı = kayıt girdisi
    buf.writeUInt32LE(10, central + 24)
    await writeFile(b.path, buf)
    await expect(load(b.path, b.dir)).rejects.toBeInstanceOf(ZipError)
  })

  it('CB-3: yükleme 422 bundle_too_large verir, sınırı ve çıkışı söyler, iz bırakmaz', async () => {
    p = await pair()
    const file = await readFile((await packet({ 'records/glossary_term.jsonl': lines(30_001) })).path)
    const boundary = '----limit'
    const payload = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="p.tabtab"\r\nContent-Type: application/octet-stream\r\n\r\n`), file, Buffer.from(`\r\n--${boundary}--\r\n`)])
    const db = p.dst.env.db
    const total = (): number => (db.prepare('SELECT total_changes() c').get() as { c: number }).c
    const before = total()
    const r = await p.dst.env.req('POST', '/imports', { session: p.dst.session, body: payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } })
    expect(r.statusCode, r.body).toBe(422)
    const j = body<Json>(r)
    expect(j.errors).toEqual([{ path: 'file', message: 'bundle_too_large' }])
    expect(j.detail).toContain('30.001 kayıt var, sınır 30.000')
    expect(j.detail).toContain(WAY_OUT)
    expect(db.prepare('SELECT COUNT(*) c FROM glossary_term').get()).toEqual({ c: 0 })
    expect(total() - before).toBeLessThanOrEqual(2) // yalnız istek düzeyi yazımlar (oturum vb.)
    expect(readdirSync(join(p.dir, 'dst-transfer'))).toEqual([])
  })
})

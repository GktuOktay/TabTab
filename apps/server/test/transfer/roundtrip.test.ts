import { existsSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { body, etagOf, type Json } from '../records/env.js'
import { ZipReader } from '../../src/transfer/zip.js'
import { INSTANCE_GROUP } from '../../src/transfer/importer.js'
import { ACTOR, exportTo, pair, rezip, seed, sha, snapshot, type Pair, type Seed } from './fixture.js'

let p: Pair
afterEach(async () => p?.close())

const AUTOSEQ = new Set(['seq'])
/** Karşılaştırmada atılan sütunlar: otomatik artanlar ve içe aktarma işareti. */
const norm = (table: string, rows: Array<Record<string, unknown>>): string[] =>
  rows
    .map((r) => {
      const o: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(r)) {
        if (AUTOSEQ.has(k) || k === 'imported' || k === 'imported_from' || k.startsWith('_cred')) continue
        o[k] = Buffer.isBuffer(v) ? v.toString('base64') : v
      }
      return JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]]))
    })
    .sort()
    .map((s) => `${table}:${s}`)

const apply = async (path: string, over: Array<{ projectId: string; action: 'merge' | 'new' | 'skip'; newCode?: string }> = [], opts = { dryRun: false, confirmMerge: true }, pass?: string) => {
  const s = await asSystem(async () => p.dst.env.services.transfer.prepareImport(`${path}.up`.length ? await copyUp(path) : path, pass))
  const res = await asSystem(() => p.dst.env.services.transfer.applyNow(s, over, opts, ACTOR))
  await p.dst.env.services.transfer.dropImport(s.id)
  return { s, res }
}

import { copyFileSync } from 'node:fs'
import { asSystem } from '../helpers.js'
let n = 0
async function copyUp(path: string): Promise<string> {
  const dest = `${p.dir}/upload-${++n}.bin`
  copyFileSync(path, dest)
  return dest
}

describe('taşıma paketi: gidiş-dönüş (spec-0008)', { timeout: 180_000 }, () => {
  it('tüm kayıt türleri + dosya: yeni kuruluma olduğu gibi eklenir (derin eşitlik), imza geçerli ve "içe aktarıldı" işaretli', async () => {
    p = await pair()
    const s: Seed = await seed(p.src)
    const path = await exportTo(p.src, p.dir, [s.project.id as string], 'parola-12345')
    const { res } = await apply(path, [], { dryRun: false, confirmMerge: false }, 'parola-12345')
    expect(res.filter((r) => r.status === 'failed'), JSON.stringify(res)).toEqual([])
    const proj = res.find((r) => r.id === s.project.id)!
    expect(proj).toMatchObject({ status: 'applied', action: 'merge', resultCode: 'SR' })

    const a = snapshot(p.src, [s.project.id as string])
    const b = snapshot(p.dst, [s.project.id as string])
    for (const [table, rows] of a) {
      expect(norm(table, b.get(table) ?? []), `${table} eşit`).toEqual(norm(table, rows))
    }
    // örnek kapsamı: her türden en az bir kayıt gerçekten pakete girdi
    for (const t of ['project', 'issue', 'issue_relation', 'issue_activity', 'question', 'decision', 'spec', 'spec_version', 'signature', 'approval', 'expectation', 'risk', 'cycle', 'glossary_term', 'plan_item', 'plan_item_link', 'document', 'document_version', 'diagram', 'diagram_version', 'diagram_pin', 'diagram_mark', 'comment', 'file', 'chat_channel', 'chat_message', 'issue_state', 'label', 'record_link']) {
      expect((a.get(t) ?? []).length, `${t} kaynakta var`).toBeGreaterThan(0)
    }
    expect(a.get('saved_view')!.length).toBe(0) // kayıtlı görünümler yalnız `all` kapsamında gider

    // dosya baytı hedef depoda
    expect(p.dst.env.services.files.store.has(s.fileSha)).toBe(true)
    // imza: içe aktarıldı + geçerli
    const g = body<Json>(await p.dst.ceo('GET', `/specs/${s.spec.id}`))
    expect(g).toMatchObject({ status: 'signed', signature: { imported: true, signatureValid: true, bodyHash: s.signedBodyHash, importedFrom: { specId: s.spec.id } } })
    // denetim satırı
    const au = p.dst.env.auditRows("action='importBundle'")
    expect(au).toHaveLength(1)
    expect(JSON.parse(au[0]!.payload_json)).toMatchObject({ mode: 'merge', sourceCode: 'SR', manifestHash: expect.stringMatching(/^[0-9a-f]{64}$/) })
    // arama dizini tetikleyicilerle yeniden kuruldu
    expect(body<{ items: unknown[] }>(await p.dst.ceo('GET', '/search?q=Birinci')).items.length).toBeGreaterThan(0)
    // iş akışı çalışıyor: içe aktarılan projede yeni iş açılır, sayaç çakışmaz
    const ni = await p.dst.ceo('POST', '/issues', { body: { projectId: s.project.id, title: 'Yeni' } })
    expect(ni.statusCode, ni.body).toBe(201)
    const cnt = (p.src.env.db.prepare('SELECT COUNT(*) c FROM issue WHERE project_id = ?').get(s.project.id) as { c: number }).c
    expect(body<Json>(ni).key).toBe(`SR-${cnt + 1}`)
  })

  it('tüm örnek (all): proje dışı dosya/sözlük ve görünüm de gelir; ikinci içe aktarma idempotent (hiç ekleme yok)', async () => {
    p = await pair()
    await seed(p.src, 'SR')
    await seed(p.src, 'AB')
    const path = await exportTo(p.src, p.dir, 'all')
    const first = await apply(path)
    expect(first.res.every((r) => r.status === 'applied'), JSON.stringify(first.res)).toBe(true)
    expect(first.res.map((r) => r.code).sort()).toEqual([null, 'AB', 'SR'].sort())
    const second = await apply(path, [], { dryRun: false, confirmMerge: true })
    for (const r of second.res) {
      expect(Object.values(r.inserted).reduce((x, y) => x + y, 0), `${r.code}`).toBe(0)
      expect(r.keptLocal).toBe(0)
    }
    expect(p.dst.env.db.prepare('SELECT COUNT(*) c FROM project').get()).toEqual({ c: 2 })
    expect(p.dst.env.auditRows("action='importBundle'")).toHaveLength(6)
  })

  it('"yeni proje" kipi: kimlikler ve anahtarlar yeniden üretilir, anahtarlar benzersiz, imza özgün kimlikle geçerli, yabancı anahtar sağlam', async () => {
    p = await pair()
    const s = await seed(p.src, 'SR')
    // hedefte aynı kod zaten var (çakışma) → yalnız "yeni" seçilebilir
    await p.dst.project('SR')
    const path = await exportTo(p.src, p.dir, [s.project.id as string])
    const up = await asSystem(async () => p.dst.env.services.transfer.prepareImport(await copyUp(path), undefined))
    const g = up.analysis.groups.find((x) => x.id === s.project.id)!
    expect(g.conflicts.map((c) => c.kind)).toContain('code_exists')
    expect(g.options).toEqual(['new', 'skip'])
    expect(g.defaultAction).toBe('new')
    expect(g.suggestedCode).toMatch(/^[A-Z]{2,5}$/)
    const res = await asSystem(() => p.dst.env.services.transfer.applyNow(up, [{ projectId: s.project.id as string, action: 'new', newCode: 'NEW' }], { dryRun: false, confirmMerge: false }, ACTOR))
    expect(res[0], JSON.stringify(res)).toMatchObject({ status: 'applied', action: 'new', resultCode: 'NEW' })
    const db = p.dst.env.db
    const np = db.prepare("SELECT * FROM project WHERE code = 'NEW'").get() as { id: string }
    expect(np.id).not.toBe(s.project.id)
    // eski kimliklerin hiçbiri hedefte yok; anahtarlar yeni önekle ve benzersiz
    const srcIds = new Set<string>()
    for (const rows of snapshot(p.src, [s.project.id as string]).values()) for (const r of rows) if (typeof r.id === 'string') srcIds.add(r.id)
    for (const t of ['issue', 'question', 'decision', 'spec', 'document', 'diagram', 'approval', 'expectation', 'file']) {
      for (const r of db.prepare(`SELECT id FROM ${t} WHERE project_id = ?`).all(np.id) as Array<{ id: string }>) expect(srcIds.has(r.id), `${t} ${r.id}`).toBe(false)
    }
    const keys = db.prepare("SELECT key FROM issue WHERE project_id = ? UNION ALL SELECT key FROM question WHERE project_id = ? UNION ALL SELECT key FROM document WHERE project_id = ?").all(np.id, np.id, np.id) as Array<{ key: string }>
    expect(keys.length).toBeGreaterThan(5)
    expect(keys.filter((k) => !k.key.startsWith('NEW-')), JSON.stringify(keys)).toEqual([])
    expect(new Set(keys.map((k) => k.key)).size).toBe(keys.length)
    const ik = (db.prepare('SELECT key FROM issue WHERE project_id = ? ORDER BY sequence').all(np.id) as Array<{ key: string }>).map((r) => r.key)
    expect(ik).toEqual(ik.map((_, i) => `NEW-${i + 1}`))
    // spec anahtarı genel benzersizdir: yeniden numaralanır ve hedefteki mevcut spec'lerle çakışmaz
    const sk = (db.prepare('SELECT key FROM spec').all() as Array<{ key: string }>).map((r) => r.key)
    expect(new Set(sk).size).toBe(sk.length)
    expect(db.pragma('foreign_key_check')).toEqual([])
    // sayılar kaynakla aynı (kimlik hariç)
    for (const t of ['issue', 'comment', 'document_version', 'signature', 'chat_message', 'plan_item_link']) {
      const srcCount = snapshot(p.src, [s.project.id as string]).get(t)!.length
      const dstCount = snapshot(p.dst, [np.id]).get(t)!.length
      expect(dstCount, t).toBe(srcCount)
    }
    // imza: spec kimliği yeniden üretildi ama kanıt özgün kimlikle doğrulanır
    const ns = db.prepare('SELECT id FROM spec WHERE project_id = ?').get(np.id) as { id: string }
    expect(ns.id).not.toBe(s.spec.id)
    const gs = body<Json>(await p.dst.ceo('GET', `/specs/${ns.id}`))
    expect(gs).toMatchObject({ status: 'signed', signature: { imported: true, signatureValid: true, importedFrom: { specId: s.spec.id } } })
    // iş ↔ spec bağı yeni kimliğe taşındı ve imzalı sayıldı
    expect((db.prepare("SELECT spec_ref FROM issue WHERE project_id = ? AND title = 'İkinci iş'").get(np.id) as { spec_ref: string }).spec_ref).toBe(ns.id)
    // yeni projede çalışma sürer
    const ni = await p.dst.ceo('POST', '/issues', { body: { projectId: np.id, title: 'Sonraki' } })
    expect(body<Json>(ni).key).toBe(`NEW-${ik.length + 1}`)
  })

  it('kuru çalıştırma: sayıları raporlar, hiçbir şey yazmaz (veritabanı, dosya deposu, denetim)', async () => {
    p = await pair()
    const s = await seed(p.src)
    const path = await exportTo(p.src, p.dir, [s.project.id as string])
    const before = p.dst.env.db.prepare('SELECT (SELECT COUNT(*) FROM project) pr, (SELECT COUNT(*) FROM issue) i, (SELECT COUNT(*) FROM audit_event) a').get()
    const { res } = await apply(path, [], { dryRun: true, confirmMerge: false })
    expect(res[0]).toMatchObject({ status: 'dry_run' })
    expect(Object.values(res[0]!.inserted).reduce((x, y) => x + y, 0)).toBeGreaterThan(30)
    expect(res[0]!.files.written).toBe(1)
    expect(p.dst.env.db.prepare('SELECT (SELECT COUNT(*) FROM project) pr, (SELECT COUNT(*) FROM issue) i, (SELECT COUNT(*) FROM audit_event) a').get()).toEqual(before)
    expect(p.dst.env.services.files.store.has(s.fileSha)).toBe(false)
    expect(p.dst.env.db.pragma('foreign_key_check')).toEqual([])
  })

  it('birleştirme: yerelde daha yeni düzenleme ezilmez; eksik kayıtlar eklenir; başka kurulumdan gelen paket onay ister', async () => {
    p = await pair()
    const s = await seed(p.src)
    const path = await exportTo(p.src, p.dir, [s.project.id as string])
    // ilk aktarım
    await apply(path)
    // hedefte yerel düzenleme (daha yeni updated_at) + paket sonradan eski kalır
    p.dst.env.clock.set('2026-11-18T12:00:00.000Z')
    const cur = await p.dst.ceo('GET', `/issues/${s.issue.id}`)
    const up = await p.dst.ceoMatch('PATCH', `/issues/${s.issue.id}`, etagOf(cur), { title: 'Yerelde değişti' })
    expect(up.statusCode, up.body).toBe(200)
    // kaynakta yeni iş (pakette olmayan)
    const extra = await p.src.ceo('POST', '/issues', { body: { projectId: s.project.id, title: 'Sonradan gelen' } })
    expect(extra.statusCode).toBe(201)
    const path2 = await exportTo(p.src, p.dir, [s.project.id as string], undefined, 'p2.tabtab')
    // aynı proje, başka kurulumdan: onay olmadan 409
    const sess = await asSystem(async () => p.dst.env.services.transfer.prepareImport(await copyUp(path2), undefined))
    expect(sess.analysis.sameInstance).toBe(false)
    expect(sess.analysis.groups.find((g) => g.id === s.project.id)).toMatchObject({ defaultAction: 'merge', conflicts: expect.arrayContaining([expect.objectContaining({ kind: 'project_exists' })]) })
    await expect(asSystem(() => p.dst.env.services.transfer.applyNow(sess, [], { dryRun: false, confirmMerge: false }, ACTOR))).rejects.toMatchObject({ code: 'merge_confirmation_required' })
    const res = await asSystem(() => p.dst.env.services.transfer.applyNow(sess, [], { dryRun: false, confirmMerge: true }, ACTOR))
    expect(res.every((r) => r.status === 'applied'), JSON.stringify(res)).toBe(true)
    const r0 = res.find((r) => r.id === s.project.id)!
    expect(r0.inserted.issue).toBe(1) // yalnız yeni iş
    expect(r0.keptLocal).toBeGreaterThan(0) // yerelde daha yeni düzenleme korundu
    expect((p.dst.env.db.prepare('SELECT title FROM issue WHERE id = ?').get(s.issue.id) as { title: string }).title).toBe('Yerelde değişti')
    expect((p.dst.env.db.prepare("SELECT COUNT(*) c FROM issue WHERE title = 'Sonradan gelen'").get() as { c: number }).c).toBe(1)
    // paket daha yeni düzenleme taşıyorsa güncellenir
    p.src.env.clock.set('2026-11-18T13:00:00.000Z')
    const sc = await p.src.ceo('GET', `/issues/${s.issue2.id}`)
    expect((await p.src.ceoMatch('PATCH', `/issues/${s.issue2.id}`, etagOf(sc), { title: 'Kaynakta yenilendi' })).statusCode).toBe(200)
    const path3 = await exportTo(p.src, p.dir, [s.project.id as string], undefined, 'p3.tabtab')
    const res3 = await asSystem(async () => p.dst.env.services.transfer.applyNow(await p.dst.env.services.transfer.prepareImport(await copyUp(path3), undefined), [], { dryRun: false, confirmMerge: true }, ACTOR))
    expect(res3.find((r) => r.id === s.project.id)!.updated.issue).toBe(1)
    expect((p.dst.env.db.prepare('SELECT title FROM issue WHERE id = ?').get(s.issue2.id) as { title: string }).title).toBe('Kaynakta yenilendi')
    expect((p.dst.env.db.prepare('SELECT title FROM issue WHERE id = ?').get(s.issue.id) as { title: string }).title).toBe('Yerelde değişti')
  })

  it('aynı kimlikli belgede iki taraf da değişmişse (aynı sürüm, farklı özet) yerel korunur ve çakışma raporlanır', async () => {
    p = await pair()
    const s = await seed(p.src)
    const path = await exportTo(p.src, p.dir, [s.project.id as string])
    await apply(path)
    // iki taraf da belgeye 3. sürümü farklı yazar
    const edit = async (w: typeof p.src, text: string): Promise<void> => {
      const g = await w.ceo('GET', `/documents/${s.doc.id}`)
      expect((await w.ceoMatch('PATCH', `/documents/${s.doc.id}`, etagOf(g), { body: text, summary: 'x' })).statusCode).toBe(200)
    }
    await edit(p.src, '# Başlık\n\nkaynak 3')
    await edit(p.dst, '# Başlık\n\nhedef 3')
    const path2 = await exportTo(p.src, p.dir, [s.project.id as string], undefined, 'c.tabtab')
    const sess = await asSystem(async () => p.dst.env.services.transfer.prepareImport(await copyUp(path2), undefined))
    const res = await asSystem(() => p.dst.env.services.transfer.applyNow(sess, [], { dryRun: false, confirmMerge: true }, ACTOR))
    const r0 = res.find((r) => r.id === s.project.id)!
    expect(r0.conflicts.join(' ')).toMatch(/Mimari|SR-DOC|iki tarafta/)
    expect(p.dst.env.db.prepare('SELECT body FROM document_version WHERE document_id = ? AND n = 3').get(s.doc.id)).toMatchObject({ body: expect.stringContaining('hedef 3') })
  })

  it('zip: çıktı standart zip ve manifest girdi özetlerini içerir', async () => {
    p = await pair()
    const s = await seed(p.src)
    const path = await exportTo(p.src, p.dir, [s.project.id as string])
    expect(existsSync(path)).toBe(true)
    const z = await ZipReader.open(path)
    const m = JSON.parse((await z.read('manifest.json')).toString('utf8'))
    expect(m).toMatchObject({ format: 'tabtab-bundle', formatVersion: 1, scope: 'projects', projects: [{ code: 'SR' }] })
    expect(m.entries[`files/${s.fileSha}`]).toMatchObject({ size: expect.any(Number) })
    expect(Object.keys(m.entries)).toContain('records/issue.jsonl')
    expect(Object.keys(m.entries)).toContain('audit/events.jsonl')
    void INSTANCE_GROUP
  })
  it('spec-0011 AC-13: agent_project_create politikası pakete girmez; ajan projesinin created_by\'ı korunur', async () => {
    p = await pair()
    const s = await seed(p.src)
    p.src.env.db.prepare("INSERT OR REPLACE INTO approval_policy (scope, kind, mode, updated_at, updated_by) VALUES ('global', 'agent_project_create', 'session', '2026-12-05T00:00:00Z', 'ceo')").run()
    p.src.env.db.prepare('UPDATE project SET created_by = ? WHERE id = ?').run('claude-code', s.project.id as string)
    const path = await exportTo(p.src, p.dir, [s.project.id as string])
    const z = await ZipReader.open(path)
    const m = JSON.parse((await z.read('manifest.json')).toString('utf8')) as { entries: Record<string, unknown> }
    expect(Object.keys(m.entries).filter((k) => k.includes('approval_policy'))).toEqual([])
    const { res } = await apply(path, [], { dryRun: false, confirmMerge: false })
    expect(res.filter((r) => r.status === 'failed'), JSON.stringify(res)).toEqual([])
    const row = p.dst.env.db.prepare('SELECT created_by FROM project WHERE id = ?').get(s.project.id as string) as { created_by: string }
    expect(row.created_by).toBe('claude-code')
    expect(p.dst.env.db.prepare("SELECT COUNT(*) AS n FROM approval_policy WHERE kind = 'agent_project_create'").get()).toMatchObject({ n: 0 })
  })
})

describe('spec-0042 AC-9: geri dönüş maliyeti pakette', { timeout: 180_000 }, () => {
  it('korunur; sütunu olmayan eski paket boş değerle alınır; question_rules pakette yoktur', async () => {
    p = await pair()
    const s = await seed(p.src)
    const pid = s.project.id as string
    p.src.env.db.prepare("UPDATE question SET rollback_cost = 'örnek maliyet' WHERE project_id = ?").run(pid)
    const costs = (): unknown[] => p.dst.env.db.prepare('SELECT DISTINCT rollback_cost AS c FROM question WHERE project_id = ?').all(pid)
    const path = await exportTo(p.src, p.dir, [pid])

    const zip = await ZipReader.open(path)
    const data = Buffer.from((await zip.read('records/question.jsonl')).toString('utf8').replace(/,"rollback_cost":"örnek maliyet"|"rollback_cost":"örnek maliyet",/g, ''))
    expect(data.toString()).not.toContain('rollback_cost')
    const manifest = JSON.parse((await zip.read('manifest.json')).toString('utf8')) as { entries: Record<string, { sha256: string; size: number }> }
    for (const name of Object.keys(manifest.entries)) if (name.endsWith('.jsonl')) expect((await zip.read(name)).toString('utf8'), name).not.toContain('question_rules')
    manifest.entries['records/question.jsonl'] = { sha256: sha(data), size: data.length }
    const old = await rezip(path, `${p.dir}/old.tabtab`, (name) => (name === 'manifest.json' ? Buffer.from(JSON.stringify(manifest)) : name === 'records/question.jsonl' ? data : undefined))

    const legacy = await apply(old, [], { dryRun: false, confirmMerge: false })
    expect(legacy.res.filter((r) => r.status === 'failed'), JSON.stringify(legacy.res)).toEqual([])
    expect(costs()).toEqual([{ c: null }])

    await p.close()
    p = await pair()
    const again = await seed(p.src)
    p.src.env.db.prepare("UPDATE question SET rollback_cost = 'örnek maliyet'").run()
    const res = await apply(await exportTo(p.src, p.dir, [again.project.id as string]), [], { dryRun: false, confirmMerge: false })
    expect(res.res.filter((r) => r.status === 'failed'), JSON.stringify(res.res)).toEqual([])
    expect(p.dst.env.db.prepare('SELECT DISTINCT rollback_cost AS c FROM question WHERE project_id = ?').all(again.project.id)).toEqual([{ c: 'örnek maliyet' }])
  })
})

describe('spec-0043 AC-11: görev alanları pakette', { timeout: 180_000 }, () => {
  it('dışa ve içe aktarımdan aynen döner', async () => {
    p = await pair()
    const s = await seed(p.src)
    const pid = s.project.id as string
    const stored = JSON.stringify({ taskCode: 'F1-T01', verifyCmd: 'npm test' })
    p.src.env.db.prepare('UPDATE issue SET task_json = ? WHERE project_id = ?').run(stored, pid)
    const path = await exportTo(p.src, p.dir, [pid])
    const { res } = await apply(path, [], { dryRun: false, confirmMerge: false })
    expect(res.filter((r) => r.status === 'failed'), JSON.stringify(res)).toEqual([])
    expect(p.dst.env.db.prepare('SELECT DISTINCT task_json AS t FROM issue WHERE project_id = ?').all(pid)).toEqual([{ t: stored }])
  })
})

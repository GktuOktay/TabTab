import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { runDemoSeed } from '../../src/cli/demo-seed.js'
import { ArchiveError, LIMITS, packArchive, unpackArchive } from '../../src/projectio/archive.js'
import { TABLES } from '../../src/projectio/tables.js'
import { identityEnv, type Env } from '../auth/env.js'
import { testConfig } from '../helpers.js'

// Proje taşıma: dışa aktar → boş veritabanına içe aktar → içerik eşit, kimlikler yeni; zararlı arşivler reddedilir.

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const dirs: string[] = []
const envs: Env[] = []
afterEach(async () => {
  while (envs.length) await envs.pop()!.close()
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

function mkEnv(): { env: Env; filesDir: string } {
  const filesDir = mkdtempSync(join(tmpdir(), 'tabtab-files-'))
  dirs.push(filesDir)
  const env = identityEnv({ TABTAB_FILES_DIR: filesDir })
  envs.push(env)
  return { env, filesDir }
}
const ctx = { principal: { kind: 'ceo' } as const, requestId: null }
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/

async function seeded() {
  const src = mkEnv()
  await runDemoSeed({ db: src.env.db, config: testConfig(), clock: src.env.clock, logger: src.env.logs.logger })
  const code = (src.env.db.prepare('SELECT code FROM project ORDER BY created_at LIMIT 1').get() as { code: string }).code
  await src.env.services.files.ingest({ data: PNG, name: 'a.png', project: code, createdBy: 'ceo' })
  const pid = (src.env.db.prepare('SELECT id FROM project WHERE code = ?').get(code) as { id: string }).id
  // demo-seed'in kapsamadığı kaynaklar: sözlük, bağlantı, plan, belge, diyagram, sohbet.
  const now = '2026-11-01T10:00:00.000Z'
  const d = src.env.db
  d.prepare("INSERT INTO glossary_term (id, project_id, term, term_key, definition, aliases_json, links_json, created_by, created_at, updated_at) VALUES ('GLOSSARY0000000000000000A1', ?, 'Terim', 'terim', 'tanım', '[]', '[]', 'ceo', ?, ?)").run(pid, now, now)
  d.prepare("INSERT INTO project_link (id, project_id, label, url) VALUES ('LINK00000000000000000000A1', ?, 'Repo', 'https://example.com')").run(pid)
  const issueId = (d.prepare('SELECT id FROM issue WHERE project_id = ? LIMIT 1').get(pid) as { id: string }).id
  d.prepare("INSERT INTO penpot_link (id, record_type, record_id, anchor, project_id, url, file_id, page_id, board_id, created_by, created_at) VALUES ('PENPOT000000000000000000A1', 'issue', ?, '', ?, 'https://design.example/x', 'f', 'p', 'b', 'ceo', ?)").run(issueId, pid, now)
  d.prepare("INSERT INTO chat_channel (id, kind, project_id, created_at) VALUES ('CHANNEL00000000000000000A1', 'project', ?, ?)").run(pid, now)
  d.prepare("INSERT INTO chat_message (id, channel_id, author, body, mentions, links, created_at, attachments) VALUES ('MESSAGE00000000000000000A1', 'CHANNEL00000000000000000A1', 'ceo', 'merhaba', '[]', ?, ?, '[]')").run(JSON.stringify([{ type: 'project', id: pid }]), now)
  return { src, code, pid }
}

const strip = (t: (typeof TABLES)[number], r: Record<string, unknown>): string => {
  const skip = new Set([...(t.pk ?? []), ...(t.fks ?? []), ...(t.actors ?? []), ...(t.json ?? []), ...(t.auto ? [t.auto] : []), 'key', 'code', 'seq', 'version', 'status', 'active_phase_id', 'author_token_id', 'token_id', 'assertion_json'])
  return JSON.stringify(Object.entries(r).filter(([k]) => !skip.has(k)).sort(([a], [b]) => a.localeCompare(b)))
}

describe('proje dışa/içe aktarma: gidiş-dönüş', () => {
  it('içerik eşit, kimlikler yeni, yabancı anahtarlar tutarlı, denetim zinciri geçerli', async () => {
    const { src, code, pid } = await seeded()
    const out = src.env.services.projectIo.export(ctx, code).value
    expect(out.manifest.counts.issue).toBeGreaterThan(0)
    expect(out.manifest.counts.file_blobs).toBe(1)
    // Sırlar arşivde yok.
    const raw = unpackArchive(out.data)
    const all = [...raw.entries()].filter(([n]) => !n.startsWith('files/')).map(([, b]) => b.toString('utf8')).join('\n')
    expect(all).not.toMatch(/password_hash|token_hash|webhook_secret|csrf_token|authenticator_data/)
    expect([...raw.keys()].some((n) => /signature|webauthn|session|agent_token/.test(n))).toBe(false)

    const dst = mkEnv()
    const imported = (await dst.env.services.projectIo.import(ctx, out.data)).value
    expect(imported.code).toBe(code)
    expect(imported.projectId).not.toBe(pid)
    expect(ULID.test(imported.projectId)).toBe(true)
    // Tablo tablo içerik karşılaştırması (kimlik/anahtar/aktör sütunları hariç).
    const newPid = imported.projectId
    for (const t of TABLES) {
      const a = src.env.db.prepare(`SELECT * FROM ${t.name} WHERE ${t.where}`).all({ p: pid }) as Array<Record<string, unknown>>
      const b = dst.env.db.prepare(`SELECT * FROM ${t.name} WHERE ${t.where}`).all({ p: newPid }) as Array<Record<string, unknown>>
      expect(b.length, t.name).toBe(a.length)
      expect(b.map((r) => strip(t, r)).sort(), t.name).toEqual(a.map((r) => strip(t, r)).sort())
      for (const r of b) for (const c of t.pk ?? []) expect(ULID.test(String(r[c])) , `${t.name}.${c}`).toBe(true)
    }
    // Kimlik çakışması yok; yabancı anahtar bütünlüğü; sohbet bağı yeni proje kimliğine eşlendi.
    const srcIds = new Set((src.env.db.prepare('SELECT id FROM issue').all() as Array<{ id: string }>).map((r) => r.id))
    for (const r of dst.env.db.prepare('SELECT id FROM issue').all() as Array<{ id: string }>) expect(srcIds.has(r.id)).toBe(false)
    expect(dst.env.db.pragma('foreign_key_check')).toEqual([])
    const msg = dst.env.db.prepare('SELECT links FROM chat_message').get() as { links: string }
    expect(JSON.parse(msg.links)).toEqual([{ type: 'project', id: newPid }])
    // Spec imzaları taşınmaz: imzalı spec'ler imza bekler; uyarı verilir.
    expect(dst.env.db.prepare("SELECT COUNT(*) AS c FROM spec WHERE status = 'signed'").get()).toEqual({ c: 0 })
    expect(dst.env.db.prepare('SELECT COUNT(*) AS c FROM signature').get()).toEqual({ c: 0 })
    expect(imported.warnings.join(' ')).toMatch(/imza/)
    // Dosya blobu yazıldı.
    const sha = createHash('sha256').update(PNG).digest('hex')
    expect(existsSync(join(dst.filesDir, sha.slice(0, 2), sha))).toBe(true)
    // Denetim: yeni olay yazıldı, eski zincir kopyalanmadı, zincir geçerli.
    const ev = dst.env.auditRows("action = 'project.imported'")
    expect(ev).toHaveLength(1)
    expect(JSON.parse(ev[0]!.payload_json)).toMatchObject({ sourceCode: code, sourceProjectId: pid })
    expect(dst.env.auditRows("action != 'project.imported'")).toHaveLength(0)
    expect(src.env.auditRows("action = 'project.exported'")).toHaveLength(1)
    // Tetikleyiciler yerinde (F-1 koruması geri kuruldu).
    expect(dst.env.db.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type='trigger' AND name LIKE 'f1_issue_start_guard%'").get()).toEqual({ c: 2 })
  })

  it('aynı kod doluysa 409; başka kodla ikinci kez içe aktarılır, anahtarlar yeni koda geçer', async () => {
    const { src, code } = await seeded()
    const out = src.env.services.projectIo.export(ctx, code).value
    await expect(src.env.services.projectIo.import(ctx, out.data)).rejects.toMatchObject({ status: 409, code: 'code_taken' })
    const r = (await src.env.services.projectIo.import(ctx, out.data, { code: 'ZZZ' })).value
    expect(r.code).toBe('ZZZ')
    const keys = src.env.db.prepare('SELECT key FROM issue WHERE project_id = ?').all(r.projectId) as Array<{ key: string }>
    expect(keys.length).toBeGreaterThan(0)
    for (const k of keys) expect(k.key.startsWith('ZZZ-')).toBe(true)
    expect(src.env.db.pragma('foreign_key_check')).toEqual([])
  })

  it('hata olursa işlem geri alınır: proje ve yeni bloblar kalmaz', async () => {
    const { src, code } = await seeded()
    const out = src.env.services.projectIo.export(ctx, code).value
    const dst = mkEnv()
    // Bozuk satır: var olmayan yabancı anahtar zorunlu sütuna (project_id) düşer → içe aktarma başarısız.
    const raw = unpackArchive(out.data)
    const issues = JSON.parse(raw.get('data/issue.json')!.toString('utf8')) as Array<Record<string, unknown>>
    issues[0]!.state_id = 'NOSUCHSTATE0000000000000000'
    const forged = repack(raw, 'data/issue.json', issues)
    await expect(dst.env.services.projectIo.import(ctx, forged)).rejects.toBeTruthy()
    expect(dst.env.db.prepare('SELECT COUNT(*) AS c FROM project').get()).toEqual({ c: 0 })
    expect(dst.env.db.prepare('SELECT COUNT(*) AS c FROM issue').get()).toEqual({ c: 0 })
    const sha = createHash('sha256').update(PNG).digest('hex')
    expect(existsSync(join(dst.filesDir, sha.slice(0, 2), sha))).toBe(false)
  })
})

/** Bir girdiyi değiştirip manifesti (sha256) tutarlı biçimde yeniden üretir: yalnız iş kuralı hatası sınanır. */
function repack(raw: Map<string, Buffer>, name: string, value: unknown): Buffer {
  const m = JSON.parse(raw.get('manifest.json')!.toString('utf8')) as { entries: Record<string, { sha256: string; size: number }> }
  const data = Buffer.from(JSON.stringify(value))
  m.entries[name] = { sha256: createHash('sha256').update(data).digest('hex'), size: data.length }
  const entries = [...raw.entries()].map(([n, b]) => ({ name: n, data: n === name ? data : n === 'manifest.json' ? Buffer.from(JSON.stringify(m)) : b }))
  return packArchive(entries)
}

describe('zararlı arşivler reddedilir', () => {
  const importing = async (buf: Buffer) => {
    const dst = mkEnv()
    return dst.env.services.projectIo.import(ctx, buf)
  }

  it('gzip değil / manifest yok / bozuk sha256', async () => {
    await expect(importing(Buffer.from('merhaba'))).rejects.toMatchObject({ status: 422 })
    await expect(importing(packArchive([{ name: 'identities.json', data: Buffer.from('{}') }]))).rejects.toMatchObject({ status: 422 })
    const { src, code } = await seeded()
    const out = src.env.services.projectIo.export(ctx, code).value
    const raw = unpackArchive(out.data)
    raw.set('data/issue.json', Buffer.from('[]'))
    const tampered = packArchive([...raw.entries()].map(([name, data]) => ({ name, data })))
    await expect(importing(tampered)).rejects.toMatchObject({ extra: { subcode: 'hash_mismatch' } })
  })

  it('yol aşımı ve izinsiz ad: yazıcı ve okuyucu reddeder', () => {
    expect(() => packArchive([{ name: '../evil', data: Buffer.alloc(1) }])).toThrow(ArchiveError)
    // Elle üretilmiş tar: izinsiz ad.
    const tar = rawTar('../../etc/passwd', Buffer.from('x'))
    expect(() => unpackArchive(gzipSync(tar))).toThrow(/kabul edilmez/)
    expect(() => unpackArchive(gzipSync(rawTar('/abs/manifest.json', Buffer.from('x'))))).toThrow(/kabul edilmez/)
    expect(() => unpackArchive(gzipSync(rawTar('files/' + '../'.repeat(10), Buffer.from('x'))))).toThrow(ArchiveError)
  })

  it('sembolik bağ girdisi ve yinelenen ad reddedilir', () => {
    expect(() => unpackArchive(gzipSync(rawTar('manifest.json', Buffer.alloc(0), '2')))).toThrow(/Girdi türü/)
    const dup = Buffer.concat([rawTar('manifest.json', Buffer.from('{}'), '0', false), rawTar('manifest.json', Buffer.from('{}'))])
    expect(() => unpackArchive(gzipSync(dup))).toThrow(/Yinelenen/)
  })

  it('aşırı büyük girdi ve gzip bombası reddedilir', () => {
    const small = { totalBytes: 1024 * 1024, jsonBytes: 4096, fileBytes: 4096 }
    expect(() => unpackArchive(gzipSync(rawTar('data/issue.json', Buffer.alloc(5000, 0x20))), small)).toThrow(/çok büyük/)
    expect(() => unpackArchive(gzipSync(rawTar('files/' + 'a'.repeat(64), Buffer.alloc(5000, 1))), small)).toThrow(/çok büyük/)
    const bomb = gzipSync(Buffer.alloc(8 * 1024 * 1024, 0), { level: 9 })
    expect(() => unpackArchive(bomb, small)).toThrow(/izin verilen boyutu/)
    // Varsayılan sınırlar: 512 MiB üstü açılmış toplam.
    expect(LIMITS.totalBytes).toBe(512 * 1024 * 1024)
  })

  it('daha yeni şema ve bilinmeyen sütun/yasak sütun reddedilir', async () => {
    const { src, code } = await seeded()
    const out = src.env.services.projectIo.export(ctx, code).value
    const raw = unpackArchive(out.data)
    const m = JSON.parse(raw.get('manifest.json')!.toString('utf8')) as { schema: { index: number } }
    m.schema.index = 9999
    const newer = packArchive([...raw.entries()].map(([name, data]) => ({ name, data: name === 'manifest.json' ? Buffer.from(JSON.stringify(m)) : data })))
    await expect(importing(newer)).rejects.toMatchObject({ extra: { subcode: 'schema_newer' } })
    const rows = JSON.parse(raw.get('data/label.json')!.toString('utf8')) as Array<Record<string, unknown>>
    rows[0] = { ...rows[0], password_hash: 'x' }
    await expect(importing(repack(raw, 'data/label.json', rows))).rejects.toMatchObject({ extra: { subcode: 'bad_data' } })
    rows[0] = { ...rows[0], nope: 1 }
    delete rows[0]!.password_hash
    await expect(importing(repack(raw, 'data/label.json', rows))).rejects.toMatchObject({ extra: { subcode: 'bad_data' } })
  })

  it('manifestte olmayan fazladan girdi ve sahte dosya türü reddedilir', async () => {
    const { src, code } = await seeded()
    const out = src.env.services.projectIo.export(ctx, code).value
    const raw = unpackArchive(out.data)
    const extra = packArchive([...raw.entries(), ['files/' + 'a'.repeat(64), Buffer.from('x')] as [string, Buffer]].map(([name, data]) => ({ name, data })))
    await expect(importing(extra)).rejects.toMatchObject({ extra: { subcode: 'bad_manifest' } })
    // Blobu betik içeren SVG ile değiştir (sha/manifest tutarlı): tür/süzme denetimi reddeder.
    const fileRows = JSON.parse(raw.get('data/file.json')!.toString('utf8')) as Array<Record<string, unknown>>
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
    const sha = createHash('sha256').update(svg).digest('hex')
    fileRows[0] = { ...fileRows[0], sha256: sha, mime: 'image/svg+xml', name: 'x.svg', size: svg.length }
    const m = JSON.parse(raw.get('manifest.json')!.toString('utf8')) as { entries: Record<string, { sha256: string; size: number }> }
    const oldSha = Object.keys(m.entries).find((n) => n.startsWith('files/'))!
    delete m.entries[oldSha]
    m.entries[`files/${sha}`] = { sha256: sha, size: svg.length }
    const fileJson = Buffer.from(JSON.stringify(fileRows))
    m.entries['data/file.json'] = { sha256: createHash('sha256').update(fileJson).digest('hex'), size: fileJson.length }
    const entries = [...raw.entries()].filter(([n]) => n !== oldSha).map(([name, data]) => ({ name, data: name === 'data/file.json' ? fileJson : name === 'manifest.json' ? Buffer.from(JSON.stringify(m)) : data }))
    entries.push({ name: `files/${sha}`, data: svg })
    await expect(importing(packArchive(entries))).rejects.toMatchObject({ extra: { subcode: 'bad_data' } })
  })
})

/** Ham tar üretici (kasıtlı hatalı başlıklar için). */
function rawTar(name: string, data: Buffer, type = '0', end = true): Buffer {
  const h = Buffer.alloc(512, 0)
  h.write(name, 0, 'utf8')
  h.write('0000644\0', 100, 'ascii')
  h.write(data.length.toString(8).padStart(11, '0') + '\0', 124, 'ascii')
  h.write('        ', 148, 'ascii')
  h.write(type, 156, 'ascii')
  h.write('ustar\0', 257, 'ascii')
  let sum = 0
  for (const b of h) sum += b
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'ascii')
  const pad = Buffer.alloc((512 - (data.length % 512)) % 512, 0)
  return Buffer.concat([h, data, pad, ...(end ? [Buffer.alloc(1024)] : [])])
}

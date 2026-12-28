import { asyncOf } from '../db/async.js'
import type { Db } from '../db/connection.js'
import type { FileStore } from '../files/store.js'
import { AUDIT_SELECT, REGISTRY } from './registry.js'
import { BUNDLE_FORMAT, BUNDLE_FORMAT_VERSION, encodeValue, instanceId, localSchema, type Manifest } from './bundle.js'
import { ZipWriter } from './zip.js'

// Dışa aktarma (spec-0008 §3): veritabanı okuması tek senkron geçişte (tutarlı anlık görüntü), dosya baytları sonra akarak yazılır.
// Gizli bilgi hiçbir yoldan girmez: `registry.ts` yalnız bildirilen tabloları okur; `blank` sütunlar boşlanır.

export interface ExportProgress {
  phase: 'collect' | 'files' | 'seal' | 'done'
  done: number
  total: number
  message: string
}

export interface ExportInput {
  db: Db
  store: FileStore
  appVersion: string
  nowIso: () => string
  /** Proje kimlikleri; `all` = tüm örnek. */
  projectIds: string[] | 'all'
  outPath: string
  onProgress?: (p: ExportProgress) => void
}

export async function buildBundle(i: ExportInput): Promise<Manifest> {
  const db = asyncOf(i.db)
  const all = i.projectIds === 'all'
  const ids = all ? (await db.all('SELECT id FROM project ORDER BY code') as Array<{ id: string }>).map((r) => r.id) : i.projectIds
  const params = { p: JSON.stringify(ids), all: all ? 1 : 0 }
  const instance = await instanceId(i.db, i.nowIso)

  // 1. senkron okuma (tek okuma işlemi: tutarlı görüntü)
  const lines = new Map<string, string>()
  const counts: Record<string, number> = {}
  const shas = new Set<string>()
  let projects: Manifest['projects'] = []
  let auditLines = ''
  let auditCount = 0
  await db.readTx(async () => {
    let n = 0
    for (const spec of REGISTRY) {
      i.onProgress?.({ phase: 'collect', done: n++, total: REGISTRY.length, message: spec.table })
      const rows = await db.all(spec.select, params) as Array<Record<string, unknown>>
      if (rows.length === 0) continue
      const blank = new Set(spec.blank ?? [])
      const out: string[] = []
      for (const r of rows) {
        const o: Record<string, unknown> = {}
        for (const [k, v] of Object.entries(r)) o[k] = blank.has(k) ? null : encodeValue(v)
        out.push(JSON.stringify(o))
        if (spec.table === 'file') shas.add(String(r.sha256))
        if (spec.table === 'project') projects.push({ id: String(r.id), code: String(r.code), title: String(r.title) })
      }
      counts[spec.table] = rows.length
      lines.set(spec.table, `${out.join('\n')}\n`)
    }
    const audit = await db.all(AUDIT_SELECT, params) as Array<Record<string, unknown>>
    auditCount = audit.length
    auditLines = audit.length ? `${audit.map((r) => JSON.stringify(r)).join('\n')}\n` : ''
  })
  projects = projects.sort((a, b) => a.code.localeCompare(b.code))

  // 2. zip yazımı
  const zip = new ZipWriter(i.outPath)
  const entries: Manifest['entries'] = {}
  const missing: string[] = []
  let fileBytes = 0
  let fileCount = 0
  try {
    for (const [table, text] of lines) entries[`records/${table}.jsonl`] = await zip.addBuffer(`records/${table}.jsonl`, Buffer.from(text, 'utf8'))
    if (auditLines) entries['audit/events.jsonl'] = await zip.addBuffer('audit/events.jsonl', Buffer.from(auditLines, 'utf8'))
    const list = [...shas].sort()
    let done = 0
    for (const sha of list) {
      i.onProgress?.({ phase: 'files', done: done++, total: list.length, message: `Dosya ${done}/${list.length}` })
      if (!i.store.has(sha)) {
        missing.push(sha)
        continue
      }
      const r = await zip.addStream(`files/${sha}`, i.store.stream(sha) as import('node:stream').Readable)
      entries[`files/${sha}`] = r
      fileBytes += r.size
      fileCount++
    }
    const schema = localSchema()
    const manifest: Manifest = {
      format: BUNDLE_FORMAT,
      formatVersion: BUNDLE_FORMAT_VERSION,
      appVersion: i.appVersion,
      schemaLevel: schema.level,
      schemaTag: schema.tag,
      createdAt: i.nowIso(),
      sourceInstanceId: instance,
      scope: all ? 'all' : 'projects',
      projects,
      counts,
      files: { count: fileCount, bytes: fileBytes, missing },
      audit: { events: auditCount },
      entries,
    }
    await zip.addBuffer('manifest.json', Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8'))
    await zip.close()
    return manifest
  } catch (e) {
    zip.abort()
    throw e
  }
}

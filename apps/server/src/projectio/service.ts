import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { z } from 'zod'
import { ALLOWED_MIME, FILE_LIMITS } from '@tabtab/api-contract'
import type { CoreDeps } from '../core/deps.js'
import { AppError } from '../http/problem.js'
import { ContentError, sanitizeSvg } from '../content/sanitize.js'
import { cleanFileName, detectFileType } from '../files/detect.js'
import { FileStore } from '../files/store.js'
import { loadMigrationBundle } from '../db/migrate.js'
import type { Written, WriteCtx } from '../core/tx.js'
import { ArchiveError, isAllowedName, packArchive, unpackArchive } from './archive.js'
import { FORBIDDEN_COLUMNS, TABLES, TABLE_NAMES } from './tables.js'

// Proje dışa/içe aktarma (taşıma). Dışa aktarma: tek `.tar.gz`; `manifest.json` (biçim sürümü, şema sürümü, sha256 listesi, sayılar),
// tablo başına `data/<tablo>.json`, ek dosya blobları `files/<sha256>`, `identities.json` (ajan kimlikleri: yalnız ad) ve
// salt okunur `audit-history.json`. İçe aktarma her zaman YENİ proje kurar: yeni kimlikler, tüm yabancı anahtarlar yeniden eşlenir,
// tek işlem; dosyalar işlemin içinde, COMMIT'ten hemen önce yazılır (hata olursa işlem geri alınır ve yeni yazılan bloblar silinir).

export const FORMAT_VERSION = 1
export const FORMAT_KIND = 'tabtab-project-export'

const Sha = z.string().regex(/^[0-9a-f]{64}$/)
const Manifest = z.strictObject({
  kind: z.literal(FORMAT_KIND),
  formatVersion: z.number().int(),
  createdAt: z.string(),
  sourceAppVersion: z.string(),
  schema: z.strictObject({ index: z.number().int().min(0), tag: z.string() }),
  project: z.strictObject({ id: z.string(), code: z.string(), title: z.string() }),
  counts: z.record(z.string(), z.number().int().min(0)),
  entries: z.record(z.string(), z.strictObject({ sha256: Sha, size: z.number().int().min(0) })),
  excluded: z.array(z.string()),
})
export type ExportManifest = z.infer<typeof Manifest>

const ULID_TOKEN = /\b[0-9A-HJKMNP-TV-Z]{26}\b/g
const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
const json = (v: unknown): Buffer => Buffer.from(JSON.stringify(v), 'utf8')

type Row = Record<string, string | number | null>

export interface ExportResult {
  filename: string
  data: Buffer
  manifest: ExportManifest
}

export interface ImportResult {
  projectId: string
  code: string
  title: string
  counts: Record<string, number>
  warnings: string[]
}

export interface ImportOptions {
  /** Hedefte kullanılacak proje kodu (varsayılan: arşivdeki kod; doluysa `code_taken`). */
  code?: string | undefined
}

const EXCLUDED = [
  'oturumlar, parolalar, passkey ve imza kimlik bilgileri (imzalar taşınmaz; imzalı spec yeniden imza bekler)',
  'ajan token\'ları',
  'git bağlantıları (webhook sırrı, yerel depo yolu), zamanlanmış işler, bildirimler, Runner ölçümleri, olay günlüğü',
  'kayıtlı görünümler (projeye ait değil)',
  'onay kararlarının passkey kanıtı (assertion)',
]

const toAppError = (e: ArchiveError): AppError => {
  const status = e.code === 'code_taken' ? 409 : e.code === 'not_found' ? 404 : 422
  return new AppError(status, e.code === 'code_taken' ? 'code_taken' : e.code === 'not_found' ? 'not_found' : 'validation_failed', 'Project transfer failed', e.message, { subcode: e.code })
}

export class ProjectIoService {
  readonly store: FileStore

  constructor(private readonly d: CoreDeps) {
    this.store = new FileStore(d.config.filesDir)
  }

  private findProject(ref: string): { id: string; code: string; title: string } {
    const isUlid = /^[0-9A-HJKMNP-TV-Z]{26}$/.test(ref)
    const row = (isUlid
      ? this.d.db.prepare('SELECT id, code, title FROM project WHERE id = ?').get(ref)
      : (this.d.db.prepare('SELECT id, code, title FROM project WHERE code = ?').get(ref) ??
        this.d.db.prepare('SELECT p.id, p.code, p.title FROM project p WHERE p.id = (SELECT project_id FROM project_key_alias WHERE old_code = ?)').get(ref))) as { id: string; code: string; title: string } | undefined
    if (!row) throw toAppError(new ArchiveError('not_found', 'Proje bulunamadı.'))
    return row
  }

  /* ============================== DIŞA AKTARMA ============================== */

  export(ctx: WriteCtx, ref: string): Written<ExportResult> {
    const project = this.findProject(ref)
    return this.d.uow.write(ctx, (tx) => {
      const db = this.d.db
      const entries: Array<{ name: string; data: Buffer }> = []
      const counts: Record<string, number> = {}
      const agentIds = new Set((db.prepare('SELECT id FROM agent').all() as Array<{ id: string }>).map((r) => r.id))
      const seenAgents = new Set<string>()
      const shas = new Set<string>()
      for (const t of TABLES) {
        const rows = db.prepare(`SELECT * FROM ${t.name} WHERE ${t.where}${t.order ? ` ORDER BY ${t.order}` : ''}`).all({ p: project.id }) as Row[]
        for (const r of rows) {
          for (const [k, v] of Object.entries(r)) if (Buffer.isBuffer(v)) throw new ArchiveError('bad_data', `${t.name}.${k}: ikili sütun desteklenmiyor`)
          for (const c of t.nulls ?? []) if (c in r) r[c] = null
          for (const c of t.actors ?? []) {
            const v = r[c]
            if (typeof v === 'string' && agentIds.has(v)) seenAgents.add(v)
          }
          if (t.name === 'file' && typeof r.sha256 === 'string') shas.add(r.sha256)
          if (t.name === 'project' && typeof r.logo_sha === 'string') shas.add(r.logo_sha)
        }
        counts[t.name] = rows.length
        entries.push({ name: `data/${t.name}.json`, data: json(rows) })
      }
      const agents = [...seenAgents].sort().map((id) => ({ id, displayName: (db.prepare('SELECT display_name FROM agent WHERE id = ?').get(id) as { display_name: string }).display_name }))
      entries.push({ name: 'identities.json', data: json({ owner: 'ceo', agents }) })
      const recIds = (db.prepare(`SELECT id FROM project WHERE id = @p UNION ${'SELECT id FROM issue WHERE project_id = @p UNION SELECT id FROM question WHERE project_id = @p UNION SELECT id FROM decision WHERE project_id = @p UNION SELECT id FROM spec WHERE project_id = @p UNION SELECT id FROM document WHERE project_id = @p UNION SELECT id FROM diagram WHERE project_id = @p UNION SELECT id FROM approval WHERE project_id = @p'}`).all({ p: project.id }) as Array<{ id: string }>).map((r) => r.id)
      const history: Row[] = []
      const hist = db.prepare('SELECT seq, id, at, actor_kind, actor_id, via, action, record_type, record_id, result, reason, summary, prev_hash, hash, hash_v FROM audit_event WHERE record_id = ? ORDER BY seq')
      for (const id of recIds) history.push(...(hist.all(id) as Row[]))
      history.sort((a, b) => Number(a.seq) - Number(b.seq))
      entries.push({ name: 'audit-history.json', data: json(history) })
      let fileCount = 0
      for (const sha of [...shas].sort()) {
        if (!this.store.has(sha)) continue
        entries.push({ name: `files/${sha}`, data: readFileSync(this.store.path(sha)) })
        fileCount++
      }
      counts['file_blobs'] = fileCount
      const bundle = loadMigrationBundle()
      const last = bundle.entries[bundle.entries.length - 1]!
      const manifest: ExportManifest = {
        kind: FORMAT_KIND,
        formatVersion: FORMAT_VERSION,
        createdAt: this.d.clock.nowIso(),
        sourceAppVersion: this.d.config.version,
        schema: { index: last.idx, tag: last.tag },
        project: { id: project.id, code: project.code, title: project.title },
        counts,
        entries: Object.fromEntries(entries.map((e) => [e.name, { sha256: sha256(e.data), size: e.data.length }])),
        excluded: EXCLUDED,
      }
      const manifestBuf = json(manifest)
      const data = packArchive([{ name: 'manifest.json', data: manifestBuf }, ...entries])
      tx.audit({ action: 'project.exported', recordType: 'project', recordId: project.id, summary: `Proje dışa aktarıldı: ${project.code}`, payload: { counts, manifestSha256: sha256(manifestBuf), bytes: data.length } })
      return { filename: `tabtab-${project.code}-${manifest.createdAt.slice(0, 10)}.tabtab.tar.gz`, data, manifest }
    })
  }

  /* ============================== İÇE AKTARMA ============================== */

  /** Doğrulama (işlem dışı, eşzamansız): arşiv, manifest, sha256, şema, blob türleri. Başarısızsa `AppError` fırlatır. */
  private async validate(gz: Buffer): Promise<{ manifest: ExportManifest; manifestBuf: Buffer; tables: Map<string, Row[]>; blobs: Map<string, Buffer>; agents: Array<{ id: string; displayName: string }>; historyCount: number; historyHead: string | null }> {
    try {
      const raw = unpackArchive(gz)
      const manifestBuf = raw.get('manifest.json')
      if (!manifestBuf) throw new ArchiveError('bad_manifest', 'manifest.json yok.')
      let mj: unknown
      try {
        mj = JSON.parse(manifestBuf.toString('utf8'))
      } catch {
        throw new ArchiveError('bad_manifest', 'manifest.json okunamadı.')
      }
      const parsed = Manifest.safeParse(mj)
      if (!parsed.success) throw new ArchiveError('bad_manifest', 'manifest.json geçersiz.')
      const manifest = parsed.data
      if (manifest.formatVersion !== FORMAT_VERSION) throw new ArchiveError('unsupported_version', `Desteklenmeyen biçim sürümü: ${manifest.formatVersion}.`)
      const bundle = loadMigrationBundle()
      const localIdx = bundle.entries[bundle.entries.length - 1]!.idx
      if (manifest.schema.index > localIdx) throw new ArchiveError('schema_newer', 'Arşiv bu TabTab sürümünden daha yeni bir şemayla alınmış; önce bu kurulumu güncelleyin.')
      // Girdi kümesi manifestle birebir aynı olmalı; her girdinin boyutu ve sha256'sı eşleşmeli.
      const names = [...raw.keys()].filter((n) => n !== 'manifest.json')
      const listed = Object.keys(manifest.entries)
      if (names.length !== listed.length || names.some((n) => !(n in manifest.entries))) throw new ArchiveError('bad_manifest', 'Arşivdeki girdiler manifestle uyuşmuyor.')
      for (const n of names) {
        if (!isAllowedName(n)) throw new ArchiveError('path_rejected', `Girdi adı kabul edilmez: ${n}`)
        const buf = raw.get(n)!
        const m = manifest.entries[n]!
        if (buf.length !== m.size || sha256(buf) !== m.sha256) throw new ArchiveError('hash_mismatch', `sha256/boyut uyuşmuyor: ${n}`)
        if (n.startsWith('files/') && n.slice(6) !== m.sha256) throw new ArchiveError('hash_mismatch', `Blob adı içeriğiyle uyuşmuyor: ${n}`)
      }
      const parseJson = (n: string): unknown => {
        const b = raw.get(n)
        if (!b) throw new ArchiveError('bad_manifest', `${n} yok.`)
        try {
          return JSON.parse(b.toString('utf8'))
        } catch {
          throw new ArchiveError('bad_data', `${n} JSON değil.`)
        }
      }
      const tables = new Map<string, Row[]>()
      for (const t of TABLES) {
        const v = parseJson(`data/${t.name}.json`)
        if (!Array.isArray(v)) throw new ArchiveError('bad_data', `data/${t.name}.json dizi değil.`)
        const cols = new Set((this.d.db.prepare(`PRAGMA table_info(${t.name})`).all() as Array<{ name: string }>).map((c) => c.name))
        for (const r of v as unknown[]) {
          if (r === null || typeof r !== 'object' || Array.isArray(r)) throw new ArchiveError('bad_data', `${t.name}: satır nesne değil.`)
          for (const [k, val] of Object.entries(r)) {
            if (!cols.has(k)) throw new ArchiveError('bad_data', `${t.name}.${k}: bilinmeyen sütun.`)
            if (FORBIDDEN_COLUMNS.has(k)) throw new ArchiveError('bad_data', `${t.name}.${k}: yasak sütun.`)
            if (!(val === null || typeof val === 'string' || typeof val === 'number')) throw new ArchiveError('bad_data', `${t.name}.${k}: desteklenmeyen değer türü.`)
          }
        }
        if ((v as unknown[]).length !== (manifest.counts[t.name] ?? -1)) throw new ArchiveError('bad_manifest', `Satır sayısı uyuşmuyor: ${t.name}.`)
        tables.set(t.name, v as Row[])
      }
      for (const n of Object.keys(manifest.entries)) {
        if (n.startsWith('data/') && !TABLE_NAMES.has(n.slice(5, -5))) throw new ArchiveError('bad_data', `Bilinmeyen tablo girdisi: ${n}`)
      }
      if (tables.get('project')!.length !== 1) throw new ArchiveError('bad_data', 'Arşiv tam bir proje içermeli.')
      const identities = parseJson('identities.json') as { agents?: unknown }
      const agents = z.array(z.strictObject({ id: z.string(), displayName: z.string() })).safeParse(identities.agents)
      if (!agents.success) throw new ArchiveError('bad_data', 'identities.json geçersiz.')
      const history = parseJson('audit-history.json')
      if (!Array.isArray(history)) throw new ArchiveError('bad_data', 'audit-history.json dizi değil.')
      // Blob türleri içerikten yeniden doğrulanır; SVG süzmeyle değişiyorsa (betik vb.) arşiv reddedilir.
      const blobs = new Map<string, Buffer>()
      const fileRows = tables.get('file')!
      const logo = tables.get('project')![0]!.logo_sha
      for (const f of fileRows) {
        const sha = f.sha256
        if (typeof sha !== 'string' || !/^[0-9a-f]{64}$/.test(sha)) throw new ArchiveError('bad_data', 'file.sha256 geçersiz.')
        if (!(ALLOWED_MIME as readonly string[]).includes(String(f.mime))) throw new ArchiveError('bad_data', 'file.mime izinli değil.')
        const buf = raw.get(`files/${sha}`)
        if (!buf) continue // blob yoksa satır yine içe aktarılır (kaynakta da eksikti); uyarı verilir
        if (blobs.has(sha)) continue
        const limit = f.kind === 'logo' ? FILE_LIMITS.logo : FILE_LIMITS.attachment
        if (buf.length > limit) throw new ArchiveError('too_large', 'Dosya boyut sınırını aşıyor.')
        const det = await detectFileType(buf, cleanFileName(String(f.name)))
        if (!det.ok || det.mime !== f.mime) throw new ArchiveError('bad_data', `Dosya türü içerikle uyuşmuyor: ${String(f.name).slice(0, 60)}`)
        if (det.mime === 'image/svg+xml') {
          try {
            if (sanitizeSvg(buf.toString('utf8')).changed) throw new ArchiveError('bad_data', 'SVG güvenli olmayan içerik taşıyor.')
          } catch (e) {
            if (e instanceof ContentError) throw new ArchiveError('bad_data', 'SVG geçersiz.')
            throw e
          }
        }
        blobs.set(sha, buf)
      }
      if (typeof logo === 'string' && !fileRows.some((f) => f.sha256 === logo)) throw new ArchiveError('bad_data', 'Logo dosya kaydı yok.')
      const last = (history as Row[])[history.length - 1]
      return { manifest, manifestBuf, tables, blobs, agents: agents.data, historyCount: history.length, historyHead: last && typeof last.hash === 'string' ? last.hash : null }
    } catch (e) {
      if (e instanceof ArchiveError) throw toAppError(e)
      throw e
    }
  }

  async import(ctx: WriteCtx, gz: Buffer, opts: ImportOptions = {}): Promise<Written<ImportResult>> {
    const v = await this.validate(gz)
    const db = this.d.db
    const warnings: string[] = []
    const srcProject = v.tables.get('project')![0]!
    const oldCode = String(srcProject.code)
    const newCode = opts.code ?? oldCode
    if (!/^[A-Z]{2,5}$/.test(newCode)) throw toAppError(new ArchiveError('bad_data', 'Proje kodu 2-5 büyük harf olmalı.'))
    const written: string[] = []
    try {
      return this.d.uow.write(ctx, (tx) => {
        if (db.prepare('SELECT 1 FROM project WHERE code = ? UNION SELECT 1 FROM project_key_alias WHERE old_code = ?').get(newCode, newCode)) {
          throw toAppError(new ArchiveError('code_taken', `Proje kodu zaten kullanımda: ${newCode}. Farklı bir kod verin.`))
        }
        // Kimlik eşlemesi: her kayıt kimliği için yeni ULID.
        const map = new Map<string, string>()
        for (const t of TABLES) for (const row of v.tables.get(t.name)!) for (const c of t.pk ?? []) {
          const old = row[c]
          if (typeof old === 'string' && !map.has(old)) map.set(old, this.d.ids.next('x'))
        }
        // Aktörler: ajan kimliği hedefte aynı adlı ajana, yoksa içe aktaran yöneticiye (`ceo`) eşlenir.
        const actorMap = new Map<string, string>()
        for (const a of v.agents) {
          const hit = db.prepare('SELECT id FROM agent WHERE display_name = ? ORDER BY created_at LIMIT 1').get(a.displayName) as { id: string } | undefined
          actorMap.set(a.id, hit?.id ?? 'ceo')
          if (!hit) warnings.push(`Ajan "${a.displayName}" hedefte yok; kayıtları "ceo" olarak işaretlendi.`)
        }
        const mapActor = (s: string): string => actorMap.get(s) ?? s
        const mapJson = (s: string): string => s.replace(ULID_TOKEN, (m) => map.get(m) ?? m)
        const keyFix = (s: string): string => (newCode !== oldCode && s.startsWith(`${oldCode}-`) ? `${newCode}-${s.slice(oldCode.length + 1)}` : s)

        // İmzasız spec'e bağlı işin başlama korumaları (F-1) içe aktarma süresince kaldırılır (imzalar taşınmaz); işlemle birlikte geri döner.
        const guards = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'f1_issue_start_guard%'").all() as Array<{ name: string; sql: string }>
        for (const g of guards) db.exec(`DROP TRIGGER ${g.name}`)
        db.pragma('defer_foreign_keys = ON')

        const newProjectId = map.get(String(srcProject.id))!
        let unsignedSpecs = 0
        let rekeyed = 0
        const counts: Record<string, number> = {}
        for (const t of TABLES) {
          const rows = v.tables.get(t.name)!
          let n = 0
          for (const src of rows) {
            const row: Row = { ...src }
            let drop = false
            for (const c of t.pk ?? []) if (typeof row[c] === 'string') row[c] = map.get(row[c] as string)!
            for (const c of [...(t.fks ?? []), ...(t.soft ?? [])]) {
              const val = row[c]
              if (typeof val !== 'string') continue
              const m = map.get(val)
              if (m !== undefined) row[c] = m
              else if (t.soft?.includes(c)) continue
              else if (t.dropIfUnmapped?.includes(c)) drop = true
              else row[c] = null
            }
            if (drop) continue
            for (const c of t.actors ?? []) if (typeof row[c] === 'string') row[c] = mapActor(row[c] as string)
            for (const c of t.json ?? []) if (typeof row[c] === 'string') row[c] = mapJson(row[c] as string)
            if ('key' in row && typeof row.key === 'string') row.key = keyFix(row.key)
            if (t.name === 'project') {
              row.code = newCode
              row.active_phase_id = null // döngüsel bağ: aşağıda güncellenir
              row.version = 1
            }
            if (t.name === 'spec' && typeof row.key === 'string') {
              // Spec anahtarı (`spec-nnnn`) küreseldir: hedefte boşsa korunur, doluysa küresel sayaçtan yenisi verilir.
              if (db.prepare('SELECT 1 FROM spec WHERE key = ?').get(row.key)) {
                db.prepare("INSERT OR IGNORE INTO project_counter (project_id, kind, next) VALUES ('*', 'spec', 1)").run()
                const n = (db.prepare("UPDATE project_counter SET next = next + 1 WHERE project_id = '*' AND kind = 'spec' RETURNING next - 1 AS n").get() as { n: number }).n
                row.key = `spec-${String(n).padStart(4, '0')}`
                rekeyed++
              } else {
                const m = /^spec-(\d+)$/.exec(row.key)
                if (m) {
                  db.prepare("INSERT OR IGNORE INTO project_counter (project_id, kind, next) VALUES ('*', 'spec', 1)").run()
                  db.prepare("UPDATE project_counter SET next = MAX(next, ?) WHERE project_id = '*' AND kind = 'spec'").run(Number(m[1]) + 1)
                }
              }
            }
            if (t.name === 'spec' && row.status === 'signed') {
              row.status = 'awaiting_signature'
              unsignedSpecs++
            }
            if (t.name === 'chat_message' && typeof row.channel_id !== 'string') continue
            if (t.auto) delete row[t.auto]
            if (t.reseq) row[t.reseq] = (db.prepare(`SELECT COALESCE(MAX(${t.reseq}), 0) + 1 AS n FROM ${t.name}`).get() as { n: number }).n
            const cols = Object.keys(row)
            if (cols.some((c) => c.includes('"') || c.includes('`'))) throw new ArchiveError('bad_data', 'Sütun adı geçersiz.')
            db.prepare(`INSERT INTO ${t.name} (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map((c) => `@${c}`).join(', ')})`).run(row)
            n++
          }
          counts[t.name] = n
        }
        const activePhase = srcProject.active_phase_id
        if (typeof activePhase === 'string' && map.has(activePhase)) db.prepare('UPDATE project SET active_phase_id = ? WHERE id = ?').run(map.get(activePhase), newProjectId)
        // Sayaçlar: anahtar çakışmasını önlemek için sayaç hiç geride kalmasın.
        db.prepare('INSERT OR IGNORE INTO project_counter (project_id, kind, next) VALUES (?, ?, 1)').run(newProjectId, 'issue')
        for (const g of guards) db.exec(g.sql)
        if (rekeyed > 0) warnings.push(`${rekeyed} spec anahtarı hedefte kullanımda olduğundan yeniden numaralandı (metin içindeki "spec-nnnn" anmaları değişmez).`)
        if (unsignedSpecs > 0) warnings.push(`${unsignedSpecs} spec imzası taşınmadı; spec'ler "imza bekliyor" durumuna alındı, yeniden imzalanmalı.`)
        for (const f of v.tables.get('file')!) if (typeof f.sha256 === 'string' && !v.blobs.has(f.sha256)) warnings.push(`Dosya içeriği arşivde yok: ${String(f.name).slice(0, 60)}`)
        // Dosya blobları: işlemin içinde, COMMIT'ten önce (eşzamanlı yazma; hata → işlem geri alınır, yeni bloblar silinir).
        for (const [sha, buf] of v.blobs) {
          const dest = this.store.path(sha)
          if (existsSync(dest)) continue
          mkdirSync(dirname(dest), { recursive: true, mode: 0o750 })
          const tmp = `${dest}.${process.pid}.tmp`
          writeFileSync(tmp, buf, { mode: 0o640 })
          renameSync(tmp, dest)
          written.push(dest)
        }
        const fkBad = db.pragma('foreign_key_check') as unknown[]
        if (fkBad.length > 0) throw new ArchiveError('bad_data', 'Yabancı anahtar tutarsızlığı; içe aktarma geri alındı.')
        tx.audit(
          {
            action: 'project.imported',
            recordType: 'project',
            recordId: newProjectId,
            summary: `Proje içe aktarıldı: ${newCode} (kaynak ${oldCode})`,
            payload: { sourceProjectId: srcProject.id, sourceCode: oldCode, sourceAppVersion: v.manifest.sourceAppVersion, formatVersion: v.manifest.formatVersion, manifestSha256: sha256(v.manifestBuf), counts, sourceAuditEvents: v.historyCount, sourceAuditHead: v.historyHead },
          },
          { anchor: false },
        )
        return { projectId: newProjectId, code: newCode, title: String(srcProject.title), counts, warnings }
      })
    } catch (e) {
      for (const p of written) rmSync(p, { force: true })
      if (e instanceof ArchiveError) throw toAppError(e)
      throw e
    }
  }
}

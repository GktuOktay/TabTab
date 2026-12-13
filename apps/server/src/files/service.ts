import { createHash } from 'node:crypto'
import { FILE_LIMITS, type FileMeta } from '@tabtab/api-contract'
import type { Principal, Visibility } from '@tabtab/domain'
import type { z } from 'zod'
import type { CoreDeps } from '../core/deps.js'
import { notFound, validation } from '../core/errors.js'
import { Scope, assertProjectWritable } from '../core/scope.js'
import type { Written, WriteCtx } from '../core/tx.js'
import { ContentError, sanitizeSvg } from '../content/sanitize.js'
import { actorLabel, auditDiff, mustProject } from '../work/common.js'
import { cleanFileName, detectFileType, isLogoMime, type Mime } from './detect.js'
import { FileStore } from './store.js'

// Dosya deposu servisi (spec-0003 S-5, V-5, V-6). Sıra: boyut → içerikten tür → (SVG süzme) → özet → bayt yaz (içerik adresli,
// zararsız yetim olabilir) → tek işlemde `file` satırı + denetim. Tür/boyut redleri `422 validation_failed` (`forbidden_file_type`).

export type FileView = z.infer<typeof FileMeta>

export interface FileRow {
  id: string
  sha256: string
  name: string
  mime: Mime
  size: number
  kind: 'logo' | 'attachment'
  project_id: string | null
  visibility: Visibility
  created_by: string
  created_at: string
}

const toView = (r: FileRow, sanitized = false): FileView => ({
  id: r.id,
  sha256: r.sha256,
  name: r.name,
  mime: r.mime,
  size: r.size,
  kind: r.kind,
  projectId: r.project_id,
  visibility: r.visibility,
  createdAt: r.created_at,
  url: `/api/v1/files/${r.sha256}`,
  sanitized,
})

export interface UploadInput {
  data: Buffer
  name: string
  kind: 'logo' | 'attachment'
  /** Proje kodu ya da id. */
  project?: string | undefined
  visibility?: Visibility | undefined
}

export class FileService {
  readonly store: FileStore
  /** Süreç içi `özet -> uçuştaki istek` sayacı (CB-5): `put`'tan önce, `existsSync` ile aynı eşzamanlı adımda artar, `finally`'de azalır. */
  private readonly inflight = new Map<string, number>()

  constructor(private readonly d: CoreDeps) {
    this.store = new FileStore(d.config.filesDir)
  }

  private async prepare(input: UploadInput): Promise<{ data: Buffer; mime: Mime; sha: string; sanitized: boolean; name: string }> {
    const limit = input.kind === 'logo' ? FILE_LIMITS.logo : FILE_LIMITS.attachment
    if (input.data.length > limit) throw validation({ path: 'file', code: 'file_too_large' })
    const name = cleanFileName(input.name)
    const det = await detectFileType(input.data, name)
    if (!det.ok) throw validation({ path: 'file', code: det.reason })
    if (input.kind === 'logo' && !isLogoMime(det.mime)) throw validation({ path: 'file', code: 'forbidden_file_type' })
    let data = input.data
    let sanitized = false
    if (det.mime === 'image/svg+xml') {
      try {
        const s = sanitizeSvg(data.toString('utf8'))
        data = Buffer.from(s.text, 'utf8')
        sanitized = s.changed
      } catch (e) {
        if (e instanceof ContentError) throw validation({ path: 'file', code: 'forbidden_file_type' })
        throw e
      }
      if (data.length > limit) throw validation({ path: 'file', code: 'file_too_large' })
    }
    return { data, mime: det.mime, sha: createHash('sha256').update(data).digest('hex'), sanitized, name }
  }

  /**
   * Baytı yazar, sonra `run`'ı (satır yazımı) çalıştırır. `run` başarısızsa ve bayt bu çağrıyla yaratıldıysa (`created`), uçuşta başka
   * istek ve bu özeti gösteren satır (logo dahil) yoksa silinir; sayaç düşümü, denetimler ve silme TEK eşzamanlı adımdır (araya await girmez).
   * Başka durumda bayt ASLA silinmez: iki başarısızlık yarışında artık kalabilir (güvenli taraf). Silme hatası yutulur ve kaydedilir.
   */
  private async withBytes<T>(sha: string, data: Buffer, run: () => T | Promise<T>): Promise<T> {
    this.inflight.set(sha, (this.inflight.get(sha) ?? 0) + 1) // store.put'un existsSync'iyle aynı eşzamanlı adım
    let created = false
    let ok = false
    try {
      created = (await this.store.put(sha, data))?.created === true // bilinmeyen = oluşturmadı
      const out = await run()
      ok = true
      return out
    } finally {
      const left = (this.inflight.get(sha) ?? 1) - 1
      if (left > 0) this.inflight.set(sha, left)
      else this.inflight.delete(sha)
      if (!ok && created && left === 0) this.dropOrphan(sha)
    }
  }

  /** Eşzamanlı: satır yoksa baytı siler; hiçbir hata dışarı çıkmaz (asıl hata korunur). */
  private dropOrphan(sha: string): void {
    try {
      const used = this.d.db.prepare('SELECT 1 AS x FROM file WHERE sha256 = ? UNION ALL SELECT 1 FROM project WHERE logo_sha = ? LIMIT 1').get(sha, sha)
      if (used) return
      this.store.removeSync(sha)
    } catch (err) {
      this.d.logger.error({ err, sha }, 'sahipsiz dosya baytı silinemedi')
    }
  }

  /** Ek yükleme (CEO ya da `write:docs` ajanı; ajan dosyası hep `internal`). Logo için `setLogo`. */
  async upload(ctx: WriteCtx, input: UploadInput): Promise<Written<FileView>> {
    if (input.kind === 'logo') throw validation({ path: 'kind', code: 'use_logo_endpoint' })
    const scope = Scope.of(ctx.principal)
    const project = input.project !== undefined ? mustProject(this.d.repo, scope, input.project) : null
    const p = await this.prepare(input)
    const visibility: Visibility = ctx.principal.kind === 'ceo' ? (input.visibility ?? 'internal') : 'internal'
    return this.withBytes(p.sha, p.data, () => this.d.uow.write(ctx, (tx) => {
      assertProjectWritable(this.d.db, project?.id) // bayt yazımı sırasında arşivlenmiş olabilir
      const row: FileRow = { id: this.d.ids.next('fl'), sha256: p.sha, name: p.name, mime: p.mime, size: p.data.length, kind: 'attachment', project_id: project?.id ?? null, visibility, created_by: actorLabel(ctx.principal), created_at: this.d.clock.nowIso() }
      this.insert(row)
      tx.audit({ action: 'uploadFile', recordType: 'file', recordId: row.id, ...auditDiff(null, { name: row.name, mime: row.mime, size: row.size, sha256: row.sha256, projectId: row.project_id, visibility }), summary: `Dosya yüklendi: ${row.mime} ${row.size} bayt` })
      return toView(row, p.sanitized)
    }))
  }

  /**
   * İçe aktarma (CLI): aynı tür/boyut denetimi, bayt yazma ve `file` satırı; denetim satırını çağıran (içe aktarıcı) yazar.
   * Reddedilen dosya `validation` hatası fırlatır.
   */
  async ingest(input: { data: Buffer; name: string; project: string; createdBy: string }): Promise<{ sha: string; id: string; mime: string; name: string; size: number }> {
    const project = mustProject(this.d.repo, Scope.of({ kind: 'system', job: 'import' }), input.project)
    const p = await this.prepare({ data: input.data, name: input.name, kind: 'attachment' })
    return this.withBytes(p.sha, p.data, () => {
      assertProjectWritable(this.d.db, project.id) // bayt yazımı sırasında arşivlenmiş olabilir; satır yazılmadan hemen önce
      const row: FileRow = { id: this.d.ids.next('fl'), sha256: p.sha, name: p.name, mime: p.mime, size: p.data.length, kind: 'attachment', project_id: project.id, visibility: 'internal', created_by: input.createdBy, created_at: this.d.clock.nowIso() }
      this.insert(row)
      return { sha: p.sha, id: row.id, mime: row.mime, name: row.name, size: row.size }
    })
  }

  /** Proje logosu (yalnız CEO; yeni logo `project.logo_sha`'yı değiştirir, eski dosya satırı kalır). */
  async setLogo(ctx: WriteCtx, projectRef: string, data: Buffer, name: string): Promise<Written<{ logo: string; file: FileView }>> {
    const scope = Scope.of(ctx.principal)
    const project = mustProject(this.d.repo, scope, projectRef)
    const p = await this.prepare({ data, name, kind: 'logo' })
    return this.withBytes(p.sha, p.data, () => this.d.uow.write(ctx, (tx) => {
      assertProjectWritable(this.d.db, project.id) // bayt yazımı sırasında arşivlenmiş olabilir
      const now = this.d.clock.nowIso()
      const row: FileRow = { id: this.d.ids.next('fl'), sha256: p.sha, name: p.name, mime: p.mime, size: p.data.length, kind: 'logo', project_id: project.id, visibility: 'customer', created_by: actorLabel(ctx.principal), created_at: now }
      this.insert(row)
      const prev = (this.d.db.prepare('SELECT logo_sha FROM project WHERE id = ?').get(project.id) as { logo_sha: string | null } | undefined)?.logo_sha ?? null
      this.d.db.prepare('UPDATE project SET logo_sha = ?, version = version + 1, updated_at = ? WHERE id = ?').run(p.sha, now, project.id)
      tx.audit({ action: 'setProjectLogo', recordType: 'project', recordId: project.id, ...auditDiff({ logo: prev }, { logo: p.sha, mime: row.mime, size: row.size }), summary: `${project.code} logosu değişti` })
      return { logo: `/api/v1/files/${p.sha}`, file: toView(row, p.sanitized) }
    }))
  }

  private insert(r: FileRow): void {
    this.d.db
      .prepare('INSERT INTO file (id, sha256, name, mime, size, kind, project_id, visibility, created_by, created_at) VALUES (@id, @sha256, @name, @mime, @size, @kind, @project_id, @visibility, @created_by, @created_at)')
      .run(r)
  }

  /** Kapsamdaki bir `file` satırı varsa döner (V-5: bayt paylaşımı erişim vermez). */
  find(p: Principal, sha: string): FileRow {
    const w = Scope.of(p).withArchived().where({ project: 'f.project_id', visibility: 'f.visibility' })
    const row = this.d.db.prepare(`SELECT f.* FROM file f WHERE f.sha256 = ? AND ${w.sql} ORDER BY f.created_at DESC LIMIT 1`).get(sha, ...w.params) as FileRow | undefined
    if (!row || !this.store.has(sha)) throw notFound()
    return row
  }
}

import { namedScope } from '../work/named-scope.js'
import type { z } from 'zod'
import type { AddPenpotLinkInput, ListPenpotLinksQuery } from '@tabtab/api-contract'
import type { Principal } from '@tabtab/domain'
import type { CoreDeps } from '../core/deps.js'
import { notFound, validation } from '../core/errors.js'
import { Scope, assertProjectRowWritable, assertProjectWritable } from '../core/scope.js'
import type { Written, WriteCtx } from '../core/tx.js'
import { actorLabel } from '../work/common.js'
import { PenpotClient, type FetchFn, type PenpotMeta } from './client.js'
import { normalizeBase, parsePenpotUrl } from './url.js'

// Penpot bağlantıları (WP-9). Kayıt erişimi `Scope` ile (varsayılan-red); adres yalnız yapılandırılmış Penpot origin'ine kabul edilir;
// üst veri ve küçük resim sunucuda alınır, `penpot_meta` önbelleğine yazılır. Müşteri görünümünde hiçbir Penpot bağı görünmez.

type RecordType = z.infer<typeof AddPenpotLinkInput>['recordType']
type Input = z.infer<typeof AddPenpotLinkInput>
type Query = z.infer<typeof ListPenpotLinksQuery>

/** Önbellek ömrü; eski kayıt yenilenemezse eski haliyle gösterilir (`stale`). */
export const META_TTL_MS = 15 * 60_000
/** Ulaşılamayan Penpot için yeniden deneme aralığı. */
const RETRY_MS = 60_000
const MAX_REFRESH_PER_LIST = 5

interface LinkRow {
  id: string
  record_type: RecordType
  record_id: string
  anchor: string | null
  project_id: string | null
  url: string
  file_id: string
  page_id: string | null
  board_id: string | null
  created_by: string
  created_at: string
}
interface MetaRow {
  cache_key: string
  status: 'ok' | 'unavailable'
  file_name: string | null
  page_name: string | null
  board_name: string | null
  has_thumb: number
  fetched_at: string
}

const TABLES: Record<Exclude<RecordType, 'chat_message'>, string> = { issue: 'issue', document: 'document', question: 'question', diagram: 'diagram' }
const cacheKey = (r: Pick<LinkRow, 'file_id' | 'page_id' | 'board_id'>): string => `${r.file_id}|${r.page_id ?? ''}|${r.board_id ?? ''}`

export class PenpotService {
  private readonly client: PenpotClient

  constructor(
    private readonly d: CoreDeps,
    fetchFn: FetchFn,
  ) {
    this.client = new PenpotClient(() => this.base(), fetchFn, PenpotClient.tokenFrom(d.config.penpotTokenFile, d.config.penpotToken))
  }

  /** Ortam değişkeni, yoksa kurulum sihirbazının `penpot` adımına kaydedilen adres. */
  base(): string | null {
    const env = normalizeBase(this.d.config.penpotUrl)
    if (env) return env
    const row = this.d.db.prepare("SELECT data_json FROM setup_state WHERE step_id = 'penpot'").get() as { data_json: string } | undefined
    if (!row) return null
    try {
      return normalizeBase((JSON.parse(row.data_json) as { penpotUrl?: unknown }).penpotUrl as string | undefined)
    } catch {
      return null
    }
  }

  config(): { configured: boolean; baseUrl: string | null; tokenConfigured: boolean } {
    const base = this.base()
    return { configured: base !== null, baseUrl: base, tokenConfigured: Boolean(this.d.config.penpotToken ?? this.d.config.penpotTokenFile) }
  }

  /* ---------- kayıt çözümü (kapsamlı) ---------- */

  /** Kayıt görünür/erişilebilir mi; proje kimliğini döner. Müşteri görünümü ve kapsam dışı: 404. */
  private target(p: Principal, type: RecordType, id: string, mode: 'read' | 'write' = 'read'): { projectId: string | null } {
    // Okuma: arşivli projenin kaydı yalnız CEO'ya kimlikle açılır (REQ-4). Yazma: arşivli kayıt bulunur ve 409 verir (kapsam dışı 404).
    const scope = mode === 'write' ? Scope.of(p).forWriteGuard() : Scope.of(p).withArchived()
    if (scope.customer) throw notFound()
    if (type === 'chat_message') {
      const r = this.d.db.prepare('SELECT c.project_id AS "projectId" FROM chat_message m JOIN chat_channel c ON c.id = m.channel_id WHERE m.id = ?').get(id) as { projectId: string | null } | undefined
      if (!r) throw notFound()
      // DM (projesiz) yalnız CEO'ya açık.
      if (r.projectId === null) {
        if (p.kind === 'ceo' || p.kind === 'system') return { projectId: null }
        throw notFound()
      }
      const proj = this.d.db.prepare('SELECT id, code, visibility, archived_at FROM project WHERE id = ?').get(r.projectId) as { id: string; code: string; visibility: string; archived_at: string | null } | undefined
      if (!proj || !scope.canSeeProject(proj)) throw notFound()
      if (mode === 'write') assertProjectRowWritable(proj)
      return { projectId: r.projectId }
    }
    const table = TABLES[type]
    const w = scope.where({ project: 't.project_id', visibility: 't.visibility' })
    const r = this.d.db.prepare(`SELECT t.project_id AS "projectId" FROM ${table} t WHERE t.id = ? AND t.archived_at IS NULL AND ${w.sql}`).get(id, ...w.params) as { projectId: string } | undefined
    if (!r) throw notFound()
    if (mode === 'write') assertProjectWritable(this.d.db, r.projectId)
    return { projectId: r.projectId }
  }

  /* ---------- önbellek ---------- */

  private metaRow(key: string): MetaRow | null {
    return (this.d.db.prepare('SELECT cache_key, status, file_name, page_name, board_name, CASE WHEN thumb IS NOT NULL THEN 1 ELSE 0 END AS has_thumb, fetched_at FROM penpot_meta WHERE cache_key = ?').get(key) as MetaRow | undefined) ?? null
  }

  private writeMeta(key: string, m: PenpotMeta | null): void {
    const now = this.d.clock.nowIso()
    if (m === null) {
      // Başarısız yenileme mevcut iyi önbelleği ezmez; yalnız yoksa `unavailable` yazılır.
      if (this.metaRow(key)) return
      this.d.db.prepare("INSERT INTO penpot_meta (cache_key, status, fetched_at) VALUES (?, 'unavailable', ?)").run(key, now)
      return
    }
    this.d.db
      .prepare(
        `INSERT INTO penpot_meta (cache_key, status, file_name, page_name, board_name, thumb, thumb_type, fetched_at) VALUES (?, 'ok', ?, ?, ?, ?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET status = 'ok', file_name = excluded.file_name, page_name = excluded.page_name, board_name = excluded.board_name, thumb = excluded.thumb, thumb_type = excluded.thumb_type, fetched_at = excluded.fetched_at`,
      )
      .run(key, m.fileName, m.pageName, m.boardName, m.thumb?.bytes ?? null, m.thumb?.type ?? null, now)
  }

  private isFresh(m: MetaRow | null): boolean {
    if (!m) return false
    const age = new Date(this.d.clock.nowIso()).getTime() - new Date(m.fetched_at).getTime()
    return age < (m.status === 'ok' ? META_TTL_MS : RETRY_MS)
  }

  private async refresh(l: Pick<LinkRow, 'file_id' | 'page_id' | 'board_id'>): Promise<void> {
    const key = cacheKey(l)
    const m = await this.client.metadata(l.file_id, l.page_id, l.board_id)
    this.writeMeta(key, m)
  }

  /* ---------- görünüm ---------- */

  private view(l: LinkRow) {
    const m = this.metaRow(cacheKey(l))
    const stale = m !== null && m.status === 'ok' && !this.isFresh(m)
    return {
      id: l.id,
      recordType: l.record_type,
      recordId: l.record_id,
      anchor: l.anchor,
      projectId: l.project_id,
      url: l.url,
      fileId: l.file_id,
      pageId: l.page_id,
      boardId: l.board_id,
      createdBy: l.created_by,
      createdAt: l.created_at,
      meta: {
        status: m?.status ?? ('unavailable' as const),
        fileName: m?.file_name ?? null,
        pageName: m?.page_name ?? null,
        boardName: m?.board_name ?? null,
        hasThumbnail: m?.has_thumb === 1,
        fetchedAt: m?.fetched_at ?? null,
        stale,
      },
      thumbnailUrl: m?.has_thumb === 1 ? `/api/v1/penpot/links/${l.id}/thumbnail` : null,
    }
  }

  /* ---------- işlemler ---------- */

  async add(ctx: WriteCtx, input: Input): Promise<Written<ReturnType<PenpotService['view']>>> {
    const base = this.base()
    if (!base) throw validation({ path: 'url', code: 'penpot_not_configured' })
    const parsed = parsePenpotUrl(input.url, base)
    if (!parsed.ok) throw validation({ path: 'url', code: parsed.error })
    const t = this.target(ctx.principal, input.recordType, input.recordId, 'write')
    if ((input.anchor?.startsWith('node:') && input.recordType !== 'diagram') || (input.anchor?.startsWith('option:') && input.recordType !== 'question')) throw validation({ path: 'anchor', code: 'anchor_not_allowed' })
    const p = parsed.value
    const key = cacheKey({ file_id: p.fileId, page_id: p.pageId, board_id: p.boardId })
    // Ağ çağrısı işlem DIŞINDA (BEGIN IMMEDIATE'i tutmaz); başarısızlık bağlantıyı engellemez.
    if (!this.isFresh(this.metaRow(key))) await this.refresh({ file_id: p.fileId, page_id: p.pageId, board_id: p.boardId })
    return this.d.uow.write(ctx, (tx) => {
      assertProjectWritable(this.d.db, t.projectId) // ağ çağrısı sırasında arşivlenmiş olabilir
      const existing = this.d.db
        .prepare("SELECT * FROM penpot_link WHERE record_type = ? AND record_id = ? AND COALESCE(anchor, '') = ? AND url = ?")
        .get(input.recordType, input.recordId, input.anchor ?? '', p.url) as LinkRow | undefined
      if (existing) return this.view(existing)
      const row: LinkRow = { id: this.d.ids.next('pl'), record_type: input.recordType, record_id: input.recordId, anchor: input.anchor ?? null, project_id: t.projectId, url: p.url, file_id: p.fileId, page_id: p.pageId, board_id: p.boardId, created_by: actorLabel(ctx.principal), created_at: this.d.clock.nowIso() }
      this.d.db.prepare('INSERT INTO penpot_link (id, record_type, record_id, anchor, project_id, url, file_id, page_id, board_id, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(row.id, row.record_type, row.record_id, row.anchor, row.project_id, row.url, row.file_id, row.page_id, row.board_id, row.created_by, row.created_at)
      tx.audit({ action: 'addPenpotLink', recordType: input.recordType, recordId: input.recordId, after: { penpotLink: row.id, fileId: row.file_id, boardId: row.board_id, anchor: row.anchor }, summary: `Penpot bağlantısı eklendi (${input.recordType})` })
      return this.view(row)
    })
  }

  async list(p: Principal, q: Query): Promise<Array<ReturnType<PenpotService['view']>>> {
    // Tek proje adlandırıldıysa arşivliyse yalnız CEO görür (REQ-4); çok projeli/projesiz listede gizli.
    const scope = q.project ? Scope.of(p).withArchived() : Scope.of(p)
    if (scope.customer) return []
    let rows: LinkRow[]
    if (q.recordType && q.recordId) {
      this.target(p, q.recordType, q.recordId)
      rows = this.d.db.prepare('SELECT * FROM penpot_link WHERE record_type = ? AND record_id = ? ORDER BY created_at, id LIMIT ?').all(q.recordType, q.recordId, q.limit) as LinkRow[]
    } else {
      const named = namedScope(this.d.repo, p, q.project ? [q.project] : undefined)
      const w = named.scope.where({ project: 'l.project_id' })
      const sql = [w.sql]
      const params: unknown[] = [...w.params]
      if (named.ids) {
        const ids = named.ids
        if (ids.length === 0) throw notFound()
        sql.push('l.project_id = ?')
        params.push(ids[0])
      } else if (p.kind === 'agent') {
        sql.push('l.project_id IS NOT NULL')
      }
      if (q.recordType) {
        sql.push('l.record_type = ?')
        params.push(q.recordType)
      }
      rows = this.d.db.prepare(`SELECT l.* FROM penpot_link l WHERE ${sql.join(' AND ')} ORDER BY l.created_at DESC, l.id DESC LIMIT ?`).all(...params, q.limit) as LinkRow[]
    }
    // Eskiyen önbellek yenilenir (en çok birkaç tane; başarısızlık eskiyi korur).
    const stale = rows.filter((r) => !this.isFresh(this.metaRow(cacheKey(r))))
    const seen = new Set<string>()
    const todo = stale.filter((r) => !seen.has(cacheKey(r)) && seen.add(cacheKey(r))).slice(0, MAX_REFRESH_PER_LIST)
    await Promise.all(todo.map((r) => this.refresh(r).catch(() => undefined)))
    return rows.map((r) => this.view(r))
  }

  private linkRow(p: Principal, id: string, mode: 'read' | 'write' = 'read'): LinkRow {
    const l = this.d.db.prepare('SELECT * FROM penpot_link WHERE id = ?').get(id) as LinkRow | undefined
    if (!l) throw notFound()
    this.target(p, l.record_type, l.record_id, mode)
    return l
  }

  /** Küçük resim baytları; yoksa/erişilemezse 404. */
  thumbnail(p: Principal, id: string): { bytes: Buffer; type: string } {
    const l = this.linkRow(p, id)
    const r = this.d.db.prepare('SELECT thumb, thumb_type FROM penpot_meta WHERE cache_key = ?').get(cacheKey(l)) as { thumb: Buffer | null; thumb_type: string | null } | undefined
    if (!r?.thumb || !r.thumb_type) throw notFound()
    return { bytes: Buffer.from(r.thumb), type: r.thumb_type }
  }

  remove(ctx: WriteCtx, id: string): Written<{ id: string }> {
    return this.d.uow.write(ctx, (tx) => {
      const l = this.linkRow(ctx.principal, id, 'write')
      this.d.db.prepare('DELETE FROM penpot_link WHERE id = ?').run(id)
      tx.audit({ action: 'removePenpotLink', recordType: l.record_type, recordId: l.record_id, before: { penpotLink: l.id, fileId: l.file_id }, summary: `Penpot bağlantısı kaldırıldı (${l.record_type})` })
      return { id }
    })
  }
}

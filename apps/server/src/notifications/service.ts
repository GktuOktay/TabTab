import type { Clock as DomainClock, IdGen, Principal, Visibility } from '@tabtab/domain'
import type { Db } from '../db/connection.js'
import type { EventService } from '../events/service.js'

// Bildirim servisi (spec-0001 §6.2, §20.7, §20.10; T-8c). Görünürlük ebeveyn kaydın görünürlüğüdür ve yazım anında
// kopyalanır; `urgent` sabit kuraldır (çağıran belirleyemez); okuma tarafında principal'a göre varsayılan-red süzgeç.

export type NotificationKind = 'soru' | 'onay' | 'bildirim' | 'beklenen'
export type NotificationTone = 'success' | 'danger' | 'info' | 'warning' | 'teal'

/**
 * Olay → (tür, ton, urgent, yalnız-iç). `urgent=1` kuralları §20.10: imza onayı açıldı, zarf onayı açıldı, zincir/çapa alarmı,
 * sınır ihlali, token duraklatıldı, kurtarma kullanıldı; iş başarısızlığı KA-16. Ajan sorusu `urgent=0` (B2'de ayar).
 */
export const NOTIFICATION_EVENTS = {
  sign_opened: { kind: 'onay', tone: 'warning', urgent: true, internalOnly: false },
  approval_opened: { kind: 'onay', tone: 'warning', urgent: true, internalOnly: false },
  audit_alarm: { kind: 'bildirim', tone: 'danger', urgent: true, internalOnly: true },
  boundary_violation: { kind: 'bildirim', tone: 'danger', urgent: true, internalOnly: true },
  token_paused: { kind: 'bildirim', tone: 'warning', urgent: true, internalOnly: true },
  recovery_used: { kind: 'bildirim', tone: 'danger', urgent: true, internalOnly: true },
  job_failed: { kind: 'bildirim', tone: 'danger', urgent: true, internalOnly: true },
  runner_cap: { kind: 'bildirim', tone: 'warning', urgent: false, internalOnly: true },
  question_asked: { kind: 'soru', tone: 'info', urgent: false, internalOnly: false },
  expectation_added: { kind: 'beklenen', tone: 'info', urgent: false, internalOnly: false },
  info: { kind: 'bildirim', tone: 'info', urgent: false, internalOnly: false },
} as const satisfies Record<string, { kind: NotificationKind; tone: NotificationTone; urgent: boolean; internalOnly: boolean }>

export type NotificationEvent = keyof typeof NOTIFICATION_EVENTS

export interface NotifyInput {
  event: NotificationEvent
  title: string
  meta?: string
  projectId?: string | null
  /** Bildirimi doğuran kayıt ve görünürlüğü; yoksa (sistem alarmı) bildirim `internal`. */
  record?: { type: string; id: string; visibility: Visibility } | null
  /** Tıklanınca gidilecek adres. */
  toPath: string
  /** Metin iç başlık taşıyorsa true: kayıt müşteri-görünür olsa da bildirim `internal` (§20.10). */
  internalTitle?: boolean
}

export interface NotificationRow {
  id: string
  kind: NotificationKind
  title: string
  meta: string
  projectId: string | null
  recordType: string | null
  recordId: string | null
  toPath: string
  tone: NotificationTone | null
  urgent: boolean
  visibility: Visibility
  createdAt: string
  readAt: string | null
}

interface Raw {
  id: string
  kind: NotificationKind
  title: string
  meta: string
  project_id: string | null
  record_type: string | null
  record_id: string | null
  to_path: string
  tone: NotificationTone | null
  urgent: number
  visibility: Visibility
  created_at: string
  read_at: string | null
}

const toRow = (r: Raw): NotificationRow => ({
  id: r.id,
  kind: r.kind,
  title: r.title,
  meta: r.meta,
  projectId: r.project_id,
  recordType: r.record_type,
  recordId: r.record_id,
  toPath: r.to_path,
  tone: r.tone,
  urgent: r.urgent === 1,
  visibility: r.visibility,
  createdAt: r.created_at,
  readAt: r.read_at,
})

/** Principal'ın görebileceği satırlar için WHERE parçası; `null` = hiçbir şey görmez. */
function visibleClause(p: Principal): { sql: string; params: string[] } | null {
  if (p.kind === 'system') return { sql: '1=1', params: [] }
  if (p.kind === 'ceo') return p.customerView ? { sql: "visibility = 'customer'", params: [] } : { sql: '1=1', params: [] }
  // Ajan (§20.7): yalnız token'ın AÇIKÇA listelenen projeleri; `*` bildirimlerde geçersiz, projesiz sistem alarmları görünmez.
  const ids = p.projects === '*' ? [] : p.projects.filter((x) => x !== '*')
  if (ids.length === 0) return null
  // Token proje listesi ULID ya da proje kodu içerebilir (§8.1 `project=` ile aynı); ikisi de eşlenir.
  const ph = ids.map(() => '?').join(',')
  return { sql: `(project_id IN (${ph}) OR project_id IN (SELECT id FROM project WHERE code IN (${ph})))`, params: [...ids, ...ids] }
}

export interface ListOptions {
  unreadOnly?: boolean
  kinds?: readonly NotificationKind[]
  limit?: number
  /** Bu `createdAt:id` imlecinden eski kayıtlar. */
  before?: { createdAt: string; id: string }
}

export type CounterProvider = (principal: Principal, projectIds?: readonly string[]) => number

export class NotificationService {
  private readonly counterProviders = new Map<'questions' | 'approvals' | 'expectations', CounterProvider>()
  private events: EventService | null = null

  constructor(
    private readonly db: Db,
    private readonly clock: DomainClock,
    private readonly ids: IdGen,
  ) {}

  /** Gerçek zamanlı olay dağıtıcısı (spec-0002): her bildirim `notification` olayı üretir (yük metin taşımaz). */
  setEvents(events: EventService): void {
    this.events = events
  }

  /** Bildirim üretir; çağıranın işleminde çalışabilir (eylemle birlikte commit/rollback). */
  notify(input: NotifyInput): NotificationRow {
    const def = NOTIFICATION_EVENTS[input.event]
    if (input.title.trim().length === 0) throw new Error('notification title is required')
    const customer = !def.internalOnly && !input.internalTitle && input.record?.visibility === 'customer'
    const id = this.ids.next('nt')
    const at = this.clock.nowIso()
    this.db
      .prepare(
        `INSERT INTO notification (id, kind, title, meta, project_id, record_type, record_id, to_path, tone, urgent, visibility, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, def.kind, input.title, input.meta ?? '', input.projectId ?? null, input.record?.type ?? null, input.record?.id ?? null, input.toPath, def.tone, def.urgent ? 1 : 0, customer ? 'customer' : 'internal', at)
    const row = this.get(id)!
    this.events?.record({ type: 'notification', projectId: row.projectId, visibility: row.visibility, payload: { id, kind: row.kind, urgent: row.urgent, projectId: row.projectId } })
    return row
  }

  get(id: string): NotificationRow | null {
    const r = this.db.prepare('SELECT * FROM notification WHERE id = ?').get(id) as Raw | undefined
    return r ? toRow(r) : null
  }

  /** Principal'a görünen bildirimler, yeniden eskiye. */
  list(principal: Principal, opts: ListOptions = {}): NotificationRow[] {
    const vis = visibleClause(principal)
    if (!vis) return []
    const where = [vis.sql]
    const params: Array<string | number> = [...vis.params]
    if (opts.unreadOnly) where.push('read_at IS NULL')
    if (opts.kinds?.length) {
      where.push(`kind IN (${opts.kinds.map(() => '?').join(',')})`)
      params.push(...opts.kinds)
    }
    if (opts.before) {
      where.push('(created_at < ? OR (created_at = ? AND id < ?))')
      params.push(opts.before.createdAt, opts.before.createdAt, opts.before.id)
    }
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200)
    const rows = this.db.prepare(`SELECT * FROM notification WHERE ${where.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT ?`).all(...params, limit) as Raw[]
    return rows.map(toRow)
  }

  /** `list` ile aynı süzgeç, sayfalamasız toplam (`total`). */
  count(principal: Principal, opts: Pick<ListOptions, 'unreadOnly' | 'kinds'> = {}): number {
    const vis = visibleClause(principal)
    if (!vis) return 0
    const where = [vis.sql]
    const params: Array<string | number> = [...vis.params]
    if (opts.unreadOnly) where.push('read_at IS NULL')
    if (opts.kinds?.length) {
      where.push(`kind IN (${opts.kinds.map(() => '?').join(',')})`)
      params.push(...opts.kinds)
    }
    return (this.db.prepare(`SELECT COUNT(*) AS c FROM notification WHERE ${where.join(' AND ')}`).get(...params) as { c: number }).c
  }

  /** Bir kayda bağlı okunmamış bildirimleri okundu yapar (soru cevaplanınca, beklenen kapanınca; sistem eylemi). */
  markRecordRead(recordType: string, recordId: string, kinds?: readonly NotificationKind[]): number {
    const k = kinds?.length ? ` AND kind IN (${kinds.map(() => '?').join(',')})` : ''
    return this.db.prepare(`UPDATE notification SET read_at = ? WHERE record_type = ? AND record_id = ? AND read_at IS NULL${k}`).run(this.clock.nowIso(), recordType, recordId, ...(kinds ?? [])).changes
  }

  /** Okundu işaretler; yalnız principal'a görünen satırlar etkilenir. `ids` yoksa görünenlerin tümü. Etkilenen sayıyı döner. */
  markRead(principal: Principal, ids?: readonly string[], projectId?: string): number {
    const vis = visibleClause(principal)
    if (!vis) return 0
    const where = [vis.sql, 'read_at IS NULL']
    const params: Array<string | number> = [this.clock.nowIso(), ...vis.params]
    if (projectId) {
      where.push('project_id = ?')
      params.push(projectId)
    }
    if (ids) {
      if (ids.length === 0) return 0
      where.push(`id IN (${ids.map(() => '?').join(',')})`)
      params.push(...ids)
    }
    return this.db.prepare(`UPDATE notification SET read_at = ? WHERE ${where.join(' AND ')}`).run(...params).changes
  }

  /** `GET /counters` gövdesi (§8.2): `notifications` okunmamış sayısı (görünürlüğe göre); diğerleri ilgili servisin sağlayıcısından (T-18+). */
  counters(principal: Principal, projectIds?: readonly string[]): { questions: number; approvals: number; expectations: number; notifications: number } {
    const vis = visibleClause(principal)
    const proj = projectIds ? (projectIds.length ? { sql: ` AND project_id IN (${projectIds.map(() => '?').join(',')})`, params: [...projectIds] } : { sql: ' AND 0 = 1', params: [] }) : { sql: '', params: [] as string[] }
    const unread = vis ? (this.db.prepare(`SELECT COUNT(*) AS c FROM notification WHERE read_at IS NULL AND ${vis.sql}${proj.sql}`).get(...vis.params, ...proj.params) as { c: number }).c : 0
    const p = (k: 'questions' | 'approvals' | 'expectations'): number => this.counterProviders.get(k)?.(principal, projectIds) ?? 0
    return { questions: p('questions'), approvals: p('approvals'), expectations: p('expectations'), notifications: unread }
  }

  registerCounter(key: 'questions' | 'approvals' | 'expectations', fn: CounterProvider): void {
    this.counterProviders.set(key, fn)
  }

  /**
   * Ebeveyn kaydın görünürlüğü değişince (§20.7): `internal`'a düşüşte bildirimler hemen `internal` olur.
   * `customer`'a yükseltmede bildirim OTOMATİK yükseltilmez (başlık iç metin taşıyor olabilir; varsayılan-red);
   * müşteri-görünür bildirim yalnız `notify` ile, müşteri-görünür kayıttan üretilir.
   */
  syncVisibility(recordType: string, recordId: string, visibility: Visibility): number {
    if (visibility !== 'internal') return 0
    return this.db.prepare("UPDATE notification SET visibility = 'internal' WHERE record_type = ? AND record_id = ? AND visibility <> 'internal'").run(recordType, recordId).changes
  }
}

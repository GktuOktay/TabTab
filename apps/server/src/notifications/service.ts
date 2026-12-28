import type { Clock as DomainClock, IdGen, Principal, Visibility } from '@tabtab/domain'
import { isProjectArchived, isProjectArchivedAsync, notArchivedSql } from '../core/scope.js'
import { asyncOf, isThenable } from '../db/async.js'
import type { Db } from '../db/connection.js'
import { DEFAULT_NOTIFY_PREFS, decideDelivery, normalizePrefs } from '@tabtab/domain'
import type { NotifyChannelId, NotifyPrefsValue } from '@tabtab/domain'
import type { EventService } from '../events/service.js'
import type { ExternalNotifier } from './external.js'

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
  question_asked: { kind: 'soru', tone: 'info', urgent: false, internalOnly: false },
  expectation_added: { kind: 'beklenen', tone: 'info', urgent: false, internalOnly: false },
  info: { kind: 'bildirim', tone: 'info', urgent: false, internalOnly: false },
  // WP-13: tercih kanalları (kind sözleşmede 'bildirim' kalır; kanal ayrı sütundur).
  chat_message: { kind: 'bildirim', tone: 'info', urgent: false, internalOnly: false, channel: 'bildirim' },
  mention: { kind: 'bildirim', tone: 'teal', urgent: false, internalOnly: false, channel: 'bahsedilme' },
  agent_report: { kind: 'bildirim', tone: 'info', urgent: false, internalOnly: false, channel: 'ajan_raporu' },
  // Haftalık CEO özeti: dahili rapor, yalnız CEO'ya (kanal `rapor`).
  weekly_digest: { kind: 'bildirim', tone: 'info', urgent: false, internalOnly: true, channel: 'rapor' },
} as const satisfies Record<string, { kind: NotificationKind; tone: NotificationTone; urgent: boolean; internalOnly: boolean; channel?: NotifyChannelId }>

const channelOfKind = (k: NotificationKind): NotifyChannelId => (k === 'beklenen' ? 'bildirim' : k)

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
  channel: NotifyChannelId
  /** Yazım anında tercihten çözülen teslim kararı. */
  badge: boolean
  push: boolean
  browser: boolean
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
  channel: NotifyChannelId | null
  badge: number
  push: number
  browser: number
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
  // Sohbet kanalı ürün dışı: eski satırlardaki 'sohbet' değeri 'bildirim' sayılır (migration değişmez).
  channel: !r.channel || (r.channel as string) === 'sohbet' ? channelOfKind(r.kind) : r.channel,
  badge: r.badge === 1,
  push: r.push === 1,
  browser: r.browser === 1,
})

/** Principal'ın görebileceği satırlar için WHERE parçası; `null` = hiçbir şey görmez. */
function visibleClause(p: Principal, archived: 'hide' | 'show' = 'hide'): { sql: string; params: string[] } | null {
  // Arşivli projenin bildirimleri gizli (spec-0018 K-1/REQ-3); projesiz bildirim (`project_id` NULL) etkilenmez. Sistem her şeyi görür.
  const na = archived === 'hide' && p.kind !== 'system' ? ` AND ${notArchivedSql('project_id')}` : ''
  if (p.kind === 'system') return { sql: '1=1', params: [] }
  if (p.kind === 'ceo') return p.customerView ? { sql: `visibility = 'customer'${na}`, params: [] } : { sql: `1=1${na}`, params: [] }
  // Ajan (§20.7): yalnız token'ın AÇIKÇA listelenen projeleri; `*` bildirimlerde geçersiz, projesiz sistem alarmları görünmez.
  const ids = p.projects === '*' ? [] : p.projects.filter((x) => x !== '*')
  if (ids.length === 0) return null
  // Token proje listesi ULID ya da proje kodu içerebilir (§8.1 `project=` ile aynı); ikisi de eşlenir.
  const ph = ids.map(() => '?').join(',')
  return { sql: `(project_id IN (${ph}) OR project_id IN (SELECT id FROM project WHERE code IN (${ph})))${na}`, params: [...ids, ...ids] }
}

export interface ListOptions {
  unreadOnly?: boolean
  kinds?: readonly NotificationKind[]
  limit?: number
  /** Proje seçimi (CB-11): yalnız bu projelerin ve projesiz (`project_id` NULL) bildirimleri; LIMIT süzgeçten sonra uygulanır. Boş dizi = yalnız projesizler. */
  projectIds?: readonly string[]
  /** Bu `createdAt:id` imlecinden eski kayıtlar. */
  before?: { createdAt: string; id: string }
}

/** `named`: CEO tek proje adlandırdı (arşivli olabilir); sayaç o projeyi sayar (bildirim sayacıyla aynı kural, REQ-4). */
export type CounterProvider = (principal: Principal, projectIds?: readonly string[], named?: boolean) => number | Promise<number>

const noop = (): void => undefined

const SELECT_PREFS = "SELECT prefs_json FROM notify_pref WHERE id = 'ceo'"
const HIDE_NOTIFICATIONS = "UPDATE notification SET visibility = 'internal' WHERE record_type = ? AND record_id = ? AND visibility <> 'internal'"
const INSERT_NOTIFICATION = `INSERT INTO notification (id, kind, title, meta, project_id, record_type, record_id, to_path, tone, urgent, visibility, created_at, channel, badge, push, browser)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`

function parsePrefs(found: unknown): NotifyPrefsValue {
  if (!found) return DEFAULT_NOTIFY_PREFS
  try {
    return normalizePrefs(JSON.parse((found as { prefs_json: string }).prefs_json))
  } catch {
    return DEFAULT_NOTIFY_PREFS
  }
}

export class NotificationService {
  private readonly counterProviders = new Map<'questions' | 'approvals' | 'expectations', CounterProvider>()
  private events: EventService | null = null
  private external: ExternalNotifier | null = null

  constructor(
    private readonly db: Db,
    private readonly clock: DomainClock,
    private readonly ids: IdGen,
  ) {}

  /** Gerçek zamanlı olay dağıtıcısı (spec-0002): her bildirim `notification` olayı üretir (yük metin taşımaz). */
  setEvents(events: EventService): void {
    this.events = events
  }

  /** WP-13 ek: dış bildirim kuyruğu (e-posta/ntfy); yapılandırılmamışsa hiç kurulmaz ya da boş çalışır. */
  setExternal(external: ExternalNotifier): void {
    this.external = external
  }

  private assertTitle(input: NotifyInput): void {
    if (input.title.trim().length === 0) throw new Error('notification title is required')
  }

  private draft(input: NotifyInput, prefs: NotifyPrefsValue) {
    const def = NOTIFICATION_EVENTS[input.event]
    const customer = !def.internalOnly && !input.internalTitle && input.record?.visibility === 'customer'
    const id = this.ids.next('nt')
    const at = this.clock.nowIso()
    const channel: NotifyChannelId = ('channel' in def ? def.channel : undefined) ?? channelOfKind(def.kind)
    // Teslim kararı yazım anında çözülür (tercih sonradan değişse de geçmiş kayıt değişmez). Acil geri alınamaz onay istisnası kural içinde.
    const dec = decideDelivery(prefs, { channel, projectId: input.projectId ?? null, urgentApproval: def.urgent && def.kind === 'onay', at: new Date(at) })
    const values = [id, def.kind, input.title, input.meta ?? '', input.projectId ?? null, input.record?.type ?? null, input.record?.id ?? null, input.toPath, def.tone, def.urgent ? 1 : 0, customer ? 'customer' : 'internal', at, channel, dec.badge ? 1 : 0, dec.push ? 1 : 0, dec.browser ? 1 : 0]
    return { id, channel, dec, values }
  }

  private pushEvent(row: NotificationRow, channel: NotifyChannelId, browser: boolean) {
    return { type: 'notification' as const, projectId: row.projectId, visibility: row.visibility, payload: { id: row.id, kind: row.kind, urgent: row.urgent, projectId: row.projectId, channel, browser } }
  }

  private enqueueExternal(row: NotificationRow, dec: ReturnType<typeof decideDelivery>): void {
    if (dec.email || dec.ntfy) this.external?.enqueue({ id: row.id, title: row.title, toPath: row.toPath, urgent: row.urgent }, { email: dec.email, ntfy: dec.ntfy })
  }

  /** Bildirim üretir; çağıranın işleminde çalışabilir (eylemle birlikte commit/rollback). */
  notify(input: NotifyInput): NotificationRow | null {
    this.assertTitle(input)
    // Arşivli proje için yeni bildirim üretilmez (REQ-16); arşivden çıkınca eski okunmamışlar zaten görünür olur.
    if (input.projectId && isProjectArchived(this.db, input.projectId)) return null
    const { id, channel, dec, values } = this.draft(input, this.prefs())
    this.db.prepare(INSERT_NOTIFICATION).run(...values)
    const row = this.get(id)!
    if (dec.push) this.events?.record(this.pushEvent(row, channel, dec.browser))
    this.enqueueExternal(row, dec)
    return row
  }

  /** Açık işlem varsa ona katılır (yardımcı `aux` işlem içinde de), yoksa satır, olay ve kuyruk tek işlemdedir. */
  async notifyAsync(input: NotifyInput): Promise<NotificationRow | null> {
    this.assertTitle(input)
    const db = asyncOf(this.db)
    const write = async (): Promise<NotificationRow | null> => {
      if (input.projectId && (await isProjectArchivedAsync(db, input.projectId))) return null
      const { id, channel, dec, values } = this.draft(input, parsePrefs(await db.get(SELECT_PREFS)))
      await db.run(INSERT_NOTIFICATION, values)
      const row = toRow((await db.get('SELECT * FROM notification WHERE id = ?', [id])) as Raw)
      if (dec.push) await this.events?.recordAsync(this.pushEvent(row, channel, dec.browser))
      this.enqueueExternal(row, dec)
      return row
    }
    return db.inTx() ? write() : db.tx(write)
  }

  /** CEO bildirim tercihleri (tek satır); yoksa ya da bozuksa varsayılan. */
  prefs(): NotifyPrefsValue {
    return parsePrefs(this.db.prepare(SELECT_PREFS).get())
  }

  savePrefs(prefs: NotifyPrefsValue): void {
    this.db
      .prepare("INSERT INTO notify_pref (id, prefs_json, updated_at) VALUES ('ceo', ?, ?) ON CONFLICT(id) DO UPDATE SET prefs_json = excluded.prefs_json, updated_at = excluded.updated_at")
      .run(JSON.stringify(prefs), this.clock.nowIso())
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
    if (opts.projectIds) {
      where.push(`(project_id IS NULL${opts.projectIds.length ? ` OR project_id IN (${opts.projectIds.map(() => '?').join(',')})` : ''})`)
      params.push(...opts.projectIds)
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

  private readQuery(recordType: string, recordId: string, kinds: readonly NotificationKind[] | undefined): { sql: string; params: string[] } {
    const k = kinds?.length ? ` AND kind IN (${kinds.map(() => '?').join(',')})` : ''
    return { sql: `UPDATE notification SET read_at = ? WHERE record_type = ? AND record_id = ? AND read_at IS NULL${k}`, params: [this.clock.nowIso(), recordType, recordId, ...(kinds ?? [])] }
  }

  /** Bir kayda bağlı okunmamış bildirimleri okundu yapar (soru cevaplanınca, beklenen kapanınca; sistem eylemi). */
  markRecordRead(recordType: string, recordId: string, kinds?: readonly NotificationKind[]): number {
    const q = this.readQuery(recordType, recordId, kinds)
    return this.db.prepare(q.sql).run(...q.params).changes
  }

  async markRecordReadAsync(recordType: string, recordId: string, kinds?: readonly NotificationKind[]): Promise<number> {
    const q = this.readQuery(recordType, recordId, kinds)
    return (await asyncOf(this.db).run(q.sql, q.params)).changes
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

  private unreadQuery(principal: Principal, projectIds: readonly string[] | undefined): { named: boolean; unread: { sql: string; params: string[] } | null } {
    // CEO tek proje adlandırdıysa (arşivli olabilir) sayaç onu gösterir; çok projeli süzgeç ve müşteri görünümü gizler (REQ-4).
    const named = principal.kind === 'ceo' && principal.customerView !== true && projectIds?.length === 1
    const vis = visibleClause(principal, named ? 'show' : 'hide')
    const proj = projectIds ? (projectIds.length ? { sql: ` AND project_id IN (${projectIds.map(() => '?').join(',')})`, params: [...projectIds] } : { sql: ' AND 0 = 1', params: [] }) : { sql: '', params: [] as string[] }
    return { named, unread: vis ? { sql: `SELECT COUNT(*) AS c FROM notification WHERE read_at IS NULL AND badge = 1 AND ${vis.sql}${proj.sql}`, params: [...vis.params, ...proj.params] } : null }
  }

  /** `GET /counters` gövdesi (§8.2): `notifications` okunmamış sayısı (görünürlüğe göre); diğerleri ilgili servisin sağlayıcısından (T-18+). */
  counters(principal: Principal, projectIds?: readonly string[]): { questions: number; approvals: number; expectations: number; notifications: number } {
    const { named, unread } = this.unreadQuery(principal, projectIds)
    const count = unread ? (this.db.prepare(unread.sql).get(...unread.params) as { c: number }).c : 0
    const p = (k: 'questions' | 'approvals' | 'expectations'): number => {
      // eslint-disable-next-line tabtab/promise-handled -- sağlayıcı senkron da olabilir; söz dönerse aşağıda reddedilir
      const v = this.counterProviders.get(k)?.(principal, projectIds, named) ?? 0
      if (!isThenable(v)) return v
      v.then(noop, noop)
      throw new Error(`counter provider '${k}' is async; use countersAsync`)
    }
    return { questions: p('questions'), approvals: p('approvals'), expectations: p('expectations'), notifications: count }
  }

  async countersAsync(principal: Principal, projectIds?: readonly string[]): Promise<{ questions: number; approvals: number; expectations: number; notifications: number }> {
    const { named, unread } = this.unreadQuery(principal, projectIds)
    const db = asyncOf(this.db)
    return db.readTx(async () => {
      const count = unread ? ((await db.get(unread.sql, unread.params)) as { c: number }).c : 0
      const p = async (k: 'questions' | 'approvals' | 'expectations'): Promise<number> => (await this.counterProviders.get(k)?.(principal, projectIds, named)) ?? 0
      return { questions: await p('questions'), approvals: await p('approvals'), expectations: await p('expectations'), notifications: count }
    })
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
    return this.db.prepare(HIDE_NOTIFICATIONS).run(recordType, recordId).changes
  }

  async syncVisibilityAsync(recordType: string, recordId: string, visibility: Visibility): Promise<number> {
    if (visibility !== 'internal') return 0
    return (await asyncOf(this.db).run(HIDE_NOTIFICATIONS, [recordType, recordId])).changes
  }
}

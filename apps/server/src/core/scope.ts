import type { Principal } from '@tabtab/domain'
import type { AsyncDb } from '../db/async.js'
import type { Db } from '../db/connection.js'
import { ruleViolation } from './errors.js'

// Görünürlük süzgeci (spec-0001 §20.7, K-29, T-15): VARSAYILAN-RED, repository düzeyinde. Her okuma sorgusu bir `Scope`
// ile kurulur; süzme sorguya sunucuda eklenir, istemci kapatamaz. Süzgeçsiz sorgu yalnız `system` principal'ının
// kapsamıyla yapılabilir (`Scope.of({kind:'system'})`); eslint `src/work/*` altında `db.prepare` kullanımını yasaklar,
// böylece SQL yalnız `repo.ts`'de (kapsam parametresiyle) yazılır.

export interface SqlPart {
  sql: string
  params: string[]
}

export interface ColumnNames {
  /** Kaydın proje sütunu (örn. `i.project_id`). Proje tablosunun kendisi için `id` sütunu. */
  project: string
  /** `visibility` sütunu; verilmezse yalnız proje kısıtı uygulanır. */
  visibility?: string
  /** Yalnız proje tablosu için: `code` sütunu (ajan listesi kod da içerebilir). */
  code?: string
  /** Yalnız proje tablosu için: `archived_at` sütunu; verilmezse `project` sütunundaki `id` yerine `archived_at` konur (`p.id` -> `p.archived_at`). */
  archivedAt?: string
}

/** Arşiv süzgeci kipi (spec-0018 K-1): `hide` arşivli projenin kayıtlarını gizler (varsayılan), `show` göstermez/süzmez. */
export type ArchiveMode = 'hide' | 'show'

/**
 * Arşivli proje kimlikleri alt sorgusu (spec-0018 K-1/K-3). `Scope` kullanmayan ham SQL (özet, ajan masası, yoklama...)
 * bu parçayı ya da aşağıdaki `notArchivedSql` kullanır. Arşivli = `project.archived_at IS NOT NULL` (D-2).
 */
export const ARCHIVED_PROJECT_IDS_SQL = '(SELECT id FROM project WHERE archived_at IS NOT NULL)'

/**
 * Kaydın proje sütunu için arşiv koşulu. Boş proje sütunu (`notification.project_id`, `file.project_id`) etkilenmez:
 * `(col IS NULL OR col NOT IN (SELECT id FROM project WHERE archived_at IS NOT NULL))`. Parametre yok.
 */
export const notArchivedSql = (projectCol: string): string => `(${projectCol} IS NULL OR ${projectCol} NOT IN ${ARCHIVED_PROJECT_IDS_SQL})`

/* ---------- yazma koruması (spec-0018 K-2) ---------- */

/** `409 rule_violation` + `project_archived`. */
export const projectArchivedError = () => ruleViolation('project_archived', 'Project is archived; writes are closed until the CEO unarchives it.')

/** Proje satırı biliniyorsa: arşivliyse `409 project_archived` fırlatır. */
export function assertProjectRowWritable(p: { archived_at: string | null }): void {
  if (p.archived_at !== null) throw projectArchivedError()
}

/** Proje arşivli mi? `null`/bilinmeyen kimlik = hayır (kayıt yoksa 404'ü çağıran verir). Yazma işleminin (`uow.write`) İÇİNDE çağrılmalı. */
export function isProjectArchived(db: Db, projectId: string | null | undefined): boolean {
  if (projectId === null || projectId === undefined) return false
  return isArchivedRow(db.prepare(ARCHIVED_AT_SQL).get(projectId))
}

const ARCHIVED_AT_SQL = 'SELECT archived_at FROM project WHERE id = ?'
const isArchivedRow = (row: unknown): boolean => row !== undefined && (row as { archived_at: string | null }).archived_at !== null

export async function isProjectArchivedAsync(db: AsyncDb, projectId: string | null | undefined): Promise<boolean> {
  if (projectId === null || projectId === undefined) return false
  return isArchivedRow(await db.get(ARCHIVED_AT_SQL, [projectId]))
}

/** Kaydın `project_id`'si ile yazma koruması: arşivliyse `409 project_archived`; `null` proje-siz kayıt geçer. */
export function assertProjectWritable(db: Db, projectId: string | null | undefined): void {
  if (isProjectArchived(db, projectId)) throw projectArchivedError()
}

export async function assertProjectWritableAsync(db: AsyncDb, projectId: string | null | undefined): Promise<void> {
  if (await isProjectArchivedAsync(db, projectId)) throw projectArchivedError()
}

const NONE: SqlPart = { sql: '0 = 1', params: [] }

export class Scope {
  private constructor(
    readonly principal: Principal,
    /** CEO müşteri görünümü (önizleme): yalnız `visibility='customer'`. */
    readonly customer: boolean,
    /** Ajan proje listesi (kod ya da id); null = kısıt yok. */
    private readonly projects: readonly string[] | null,
    /** Çağıranın istediği ek proje daraltması (`?project=`); proje id'leri. Kapsamı genişletmez, yalnız daraltır. */
    private readonly only: readonly string[] | null = null,
    /** Arşiv kipi; varsayılan `hide`. Müşteri görünümü her zaman `hide` (kurucu zorlar). */
    archived: ArchiveMode = 'hide',
    /** Yalnız `asCustomerPreviewOfArchived`: CEO'nun müşteri biçimli arşivli proje özeti; müşteri kapsamında `hide` zorlamasını kaldırır. */
    private readonly customerPreview = false,
  ) {
    this.archived = customer && !customerPreview ? 'hide' : archived
  }

  /** Arşivli proje kayıtları bu kapsamda gizli mi (`hide`) yoksa süzülmez mi (`show`). Değişmez: yeni kapsam ancak `withArchived` vb. ile üretilir. */
  readonly archived: ArchiveMode

  /** Ek proje daraltması: görünürlük/ajan kapsamının KESİŞİMİ (boş küme = hiçbir şey). */
  narrow(projectIds: readonly string[]): Scope {
    return new Scope(this.principal, this.customer, this.projects, projectIds, this.archived, this.customerPreview)
  }

  /**
   * Müşteri biçimli ama arşivli projeyi de gösteren kapsam: YALNIZ CEO (müşteri görünümü değil) için; `customerSummary`
   * CEO'nun bir arşivli projenin müşteri görünümünü açması içindir. Ajan ve müşteri görünümünde `asCustomer()` ile aynıdır (arşivli gizli, 404).
   */
  asCustomerPreviewOfArchived(): Scope {
    if (this.principal.kind !== 'ceo' || this.customer) return this.asCustomer()
    return new Scope(this.principal, true, this.projects, this.only, 'show', true)
  }

  /** Aynı proje kapsamı, ama her zaman müşteri görünümü (WP-8: müşteri özeti ve dışa aktarma çağıran kim olursa olsun müşteri verisidir). */
  asCustomer(): Scope {
    return new Scope(this.principal, true, this.projects, this.only, this.archived)
  }

  /**
   * Arşivli kayıtları açar: YALNIZ CEO (müşteri görünümü değil) için ve YALNIZ tek proje adlandırılıp o arşivliyse ya da tek kayıt
   * kimliğiyle açılırken kullanılır (spec-0018 REQ-4); çok projeli süzgeçte ve listelerde çağrılmaz. Ajan/müşteride etkisizdir.
   */
  withArchived(): Scope {
    if (this.principal.kind !== 'ceo' || this.customer) return this
    return new Scope(this.principal, this.customer, this.projects, this.only, 'show')
  }

  /**
   * Yazma yolunda proje çözümü için (`mustProject`): arşivliyi her çağıran için görünür yapar ki CEO ve belirteç kapsamındaki
   * ajan arşivli projeyi bulup 409 `project_archived` alsın; kapsam dışı ajan yine 404 alır (proje listesi süzgeci korunur).
   * Sonucu çağıran MUTLAKA `assertProjectRowWritable` ile korur; okuma için KULLANILMAZ.
   */
  forWriteGuard(): Scope {
    if (this.customer) return this
    return new Scope(this.principal, this.customer, this.projects, this.only, 'show')
  }

  static of(p: Principal): Scope {
    if (p.kind === 'ceo') return new Scope(p, p.customerView === true, null)
    if (p.kind === 'system') return new Scope(p, false, null, null, 'show')
    return new Scope(p, false, p.projects === '*' ? null : p.projects.filter((x) => x !== '*'))
  }

  /** Ajan proje listesi boşsa hiçbir şey görmez. */
  get blocksAll(): boolean {
    return this.projects !== null && this.projects.length === 0
  }

  /** Kayıtlı proje bu kapsamda görünür mü (`code`/`id` ajan listesiyle; müşteri görünümünde ayrıca `customer`). */
  canSeeProject(p: { id: string; code: string; visibility: string; archived_at: string | null }): boolean {
    if (this.archived === 'hide' && p.archived_at !== null) return false
    if (this.projects !== null && !this.projects.includes(p.id) && !this.projects.includes(p.code)) return false
    return this.customer ? p.visibility === 'customer' : true
  }

  /**
   * WHERE parçası. Ajan: proje listesi (kod ya da id). Müşteri görünümü: kaydın kendisi `customer` ve projesi `customer`.
   * Proje tablosunun kendisi için `col.project` = `p.id`, `col.visibility` = `p.visibility`.
   */
  where(col: ColumnNames, opts: { isProject?: boolean } = {}): SqlPart {
    const parts: string[] = []
    const params: string[] = []
    if (this.projects !== null) {
      if (this.projects.length === 0) return NONE
      const ph = this.projects.map(() => '?').join(',')
      if (opts.isProject) {
        parts.push(`(${col.project} IN (${ph}) OR ${col.code ?? 'code'} IN (${ph}))`)
        params.push(...this.projects, ...this.projects)
      } else {
        parts.push(`${col.project} IN (SELECT id FROM project WHERE id IN (${ph}) OR code IN (${ph}))`)
        params.push(...this.projects, ...this.projects)
      }
    }
    if (this.only !== null) {
      if (this.only.length === 0) return NONE
      parts.push(`${col.project} IN (${this.only.map(() => '?').join(',')})`)
      params.push(...this.only)
    }
    if (this.customer) {
      if (col.visibility) parts.push(`${col.visibility} = 'customer'`)
      if (!opts.isProject) parts.push(`${col.project} IN (SELECT id FROM project WHERE visibility = 'customer')`)
    }
    // Arşiv süzgeci (K-1): varsayılan gizle. Proje tablosunun kendisi kendi `archived_at`'ini, diğer tablolar proje sütununu süzer.
    if (this.archived === 'hide') parts.push(opts.isProject ? `${col.archivedAt ?? col.project.replace(/id$/, 'archived_at')} IS NULL` : notArchivedSql(col.project))
    return parts.length ? { sql: parts.join(' AND '), params } : { sql: '1 = 1', params: [] }
  }
}

/** `visibleTo(principal)`: her repository sorgusunun başında alınır (§20.7). */
export const visibleTo = (p: Principal): Scope => Scope.of(p)

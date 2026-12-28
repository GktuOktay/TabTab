import type { Clock as DomainClock, IdGen, Visibility } from '@tabtab/domain'
import { afterCommit, detached, type AsyncDb } from '../db/async.js'
import type { Db } from '../db/connection.js'
import { insertOrder } from '../db/dialect.js'

// Gerçek zamanlı olay dağıtıcısı (spec-0002 K-45, K-46; ADR-0006). Olaylar işlemle birlikte `event_log`'a yazılır
// (geri alınırsa kaybolur) ve işlem COMMIT'inden SONRA abonelere dağıtılır; işlem dışı çağrıda hemen.
// Yük serbest metin taşımaz: kimlik, tür ve sayaç yeter, istemci ilgili sorguyu yeniden okur.

export type EventType = 'counter' | 'notification' | 'message' | 'record.changed' | 'maintenance'

export interface LiveEvent {
  id: string
  type: EventType
  projectId: string | null
  visibility: Visibility
  payload: Record<string, unknown>
  createdAt: string
}

export interface RecordEventInput {
  type: EventType
  projectId?: string | null
  /** Varsayılan `internal` (varsayılan-red); yalnız müşteri görünümüne açıkça uygun olaylar `customer`. */
  visibility?: Visibility
  payload?: Record<string, unknown>
}

interface Raw {
  id: string
  type: EventType
  project_id: string | null
  visibility: Visibility
  payload_json: string
  created_at: string
}

const toEvent = (r: Raw): LiveEvent => ({ id: r.id, type: r.type, projectId: r.project_id, visibility: r.visibility, payload: JSON.parse(r.payload_json) as Record<string, unknown>, createdAt: r.created_at })

const INSERT_EVENT = 'INSERT INTO event_log (id, type, project_id, visibility, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?)'
const SINCE_AT = `SELECT ${insertOrder('event_log')} AS r FROM event_log WHERE id = ?`
const SINCE_ROWS = `SELECT * FROM event_log WHERE ${insertOrder('event_log')} > ? ORDER BY ${insertOrder('event_log')} LIMIT ?`

const sinceResult = (rows: Raw[], limit: number): { events: LiveEvent[]; reset: boolean } => (rows.length > limit ? { events: [], reset: true } : { events: rows.map(toEvent), reset: false })

export type Subscriber = (e: LiveEvent) => void

export class EventService {
  private readonly subs = new Set<Subscriber>()
  /** SSE kalp atışı aralığı (ms); testler kısaltır. */
  heartbeatMs = 15_000

  constructor(
    private readonly db: AsyncDb,
    private readonly clock: DomainClock,
    private readonly ids: IdGen,
    /** Aynı bağlantının ham hali: `since` (T6b'ye dek senkron) ve işlem kancaları. */
    private readonly raw: Db,
  ) {}

  get subscriberCount(): number {
    return this.subs.size
  }

  private build(input: RecordEventInput): LiveEvent {
    return { id: this.ids.next('ev'), type: input.type, projectId: input.projectId ?? null, visibility: input.visibility ?? 'internal', payload: input.payload ?? {}, createdAt: this.clock.nowIso() }
  }

  /** İşlem içindeyse dağıtım o işlemin COMMIT'ine kalır (geri alınırsa düşer); dışındaysa satır COMMIT olmuştur, hemen yayılır. */
  async recordAsync(input: RecordEventInput): Promise<LiveEvent> {
    const e = this.build(input)
    await this.db.run(INSERT_EVENT, [e.id, e.type, e.projectId, e.visibility, JSON.stringify(e.payload), e.createdAt])
    if (!afterCommit(this.raw, () => this.emit(e))) this.emit(e)
    return e
  }

  private emit(e: LiveEvent): void {
    // Abone, yayanın akışına ve işlemine katılmaz (spec-0031 K6).
    detached(this.raw, () => {
      for (const s of [...this.subs]) {
        try {
          s(e)
        } catch {
          /* bozuk abone dağıtımı durdurmaz; bağlantı kendi kapanışında düşer */
        }
      }
    })
  }

  subscribe(fn: Subscriber): () => void {
    this.subs.add(fn)
    return () => {
      this.subs.delete(fn)
    }
  }

  /**
   * `lastId` sonrası olaylar (kayıt sırasıyla). `lastId` günlükte yoksa (bilinmeyen, süresi geçmiş) `reset: true`:
   * istemci tüm sorgularını yeniler. En çok `limit` olay; fazlası için de `reset` (istemci yeniler).
   */
  since(lastId: string, limit = 500): { events: LiveEvent[]; reset: boolean } {
    const at = this.raw.prepare(SINCE_AT).get(lastId) as { r: number } | undefined
    if (!at) return { events: [], reset: true }
    return sinceResult(this.raw.prepare(SINCE_ROWS).all(at.r, limit + 1) as Raw[], limit)
  }

  async sinceAsync(lastId: string, limit = 500): Promise<{ events: LiveEvent[]; reset: boolean }> {
    const db = this.db
    return db.readTx(async () => {
      const at = (await db.get(SINCE_AT, [lastId])) as { r: number } | undefined
      if (!at) return { events: [], reset: true }
      return sinceResult((await db.all(SINCE_ROWS, [at.r, limit + 1])) as Raw[], limit)
    })
  }

  /** Süresi geçmiş olayları siler (7 gün; `cleanup` işi de aynısını yapar). */
  async purge(olderThanIso: string): Promise<number> {
    return (await this.db.run('DELETE FROM event_log WHERE created_at < ?', [olderThanIso])).changes
  }
}

/** Abonenin göreceği olaylar: müşteri görünümünde yalnız `customer`. */
export const visibleToStream = (e: LiveEvent, customerView: boolean): boolean => !customerView || e.visibility === 'customer'

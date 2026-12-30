import { AsyncLocalStorage } from 'node:async_hooks'
import type { Statement } from 'better-sqlite3'
import type { Logger } from 'pino'
import { AppError } from '../http/problem.js'
import { openDatabase, type Db } from './connection.js'

// Async veri katmanı (spec-0031 R-2..R-4, Ek G; ADR-0014). İki kalıcı bağlantı: yazma bağlantısına yalnız yazma sırasından ulaşılır,
// işlem dışı okuma salt okunur bağlantıdan koşar; en dış okuma işlemi kendi salt okunur bağlantısını açar. Kalan koşullar:
//   K2 kapanmış işlem (`tx_closed`) ve paralel savepoint (`sibling_savepoint`) reddi · K4 `Uow` açık işlemde savepoint olur ·
//   K5 `Uow.writeAsync` Promise dönmeyen geri çağrıyı reddeder · K6 yayın işlem bağlamı dışında.
// Hata metinleri sabittir: SQL ve değer taşımaz.

export type Params = readonly unknown[] | Readonly<Record<string, unknown>>
/** Sıra süresi: `istek` 5 sn, `guvenlik` 60 sn. */
export type WaitClass = 'istek' | 'guvenlik'

export interface TxOptions {
  /** Varsayılan: recheck ve public `istek`; system, aux ve ilk COMMIT'ten sonrası `guvenlik`. */
  cls?: WaitClass
  /** Yardımcı yazma: yeniden denetim koşmaz, ilk COMMIT sayılmaz. */
  aux?: boolean
  /** Kimlik bilgisi ya da karar: her zaman yeniden denetler. */
  critical?: boolean
  /** Yalnız en dış `tx`. */
  deferForeignKeys?: boolean
}

export interface AsyncDb {
  get(sql: string, params?: Params): Promise<unknown>
  all(sql: string, params?: Params): Promise<unknown[]>
  run(sql: string, params?: Params): Promise<{ changes: number }>
  tx<R>(fn: () => Promise<R>, opts?: TxOptions): Promise<R>
  readTx<R>(fn: () => Promise<R>): Promise<R>
  inTx(): boolean
  /** Bu akışın açık işleminin kimliği (`Uow` çerçevesi işlem başınadır); işlem yoksa null. */
  bridgedTx(): object | null
  isOff(k: BridgeCondition): boolean
  /** Açık işlemde `fn`'i en dış COMMIT sonrasına bırakır ve true döner; işlem yoksa false. */
  afterCommit(fn: () => void): boolean
  /** Geri alınamaz dış etki gerçekleşti (push bitti, ileti gitti): ilk COMMIT gibi sayılır. */
  externalEffect(): void
  /** Bu akışta aux olmayan bir COMMIT ya da dış etki oldu mu. */
  hasCommitted(): boolean
  /** Yazma sırasını ve süren okuma işlemlerini bekler; kendi açtığı bağlantıları kapatır, verilenleri kapatmaz. */
  close(): Promise<void>
}

/**
 * `caller`: sıra sınırının anahtarı (`ceo`, `agent:<id>`, public'te istemci adresi). `run` reddederse AppError fırlatır.
 * `charge`: akışın yardımcı olmayan ilk işleminde, `run`'dan sonra ve aynı işlemde koşar (spec-0041 yazma sayacı).
 */
export type Authority =
  | { kind: 'recheck'; caller: string; run: () => Promise<void>; charge?: () => Promise<void> }
  | { kind: 'public'; caller: string; run?: () => Promise<void> }
  | { kind: 'system'; name: string; caller?: string }

export type BridgeCondition = 'K2' | 'K4' | 'K5' | 'K6'

/** Yalnız test; NODE_ENV=production iken verilirse kurucu hata fırlatır. */
export interface AsyncDbTestOptions {
  off?: BridgeCondition[]
  delay?: () => Promise<void>
  sharedContext?: boolean
  /** Hiç bağlam yokken geçerli yetki; servisi doğrudan çağıran testler için. */
  outsideContext?: Authority
}

export interface SqliteAsyncDbOptions {
  logger?: Logger
  /** Hazır salt okunur bağlantı (işlem dışı okuma); verilmezse gerekince açılır ve `close()` ile kapanır. */
  read?: Db
  test?: AsyncDbTestOptions
}

const WAIT_MS: Record<WaitClass, number> = { istek: 5_000, guvenlik: 60_000 }
const LOCK_RETRY_MS = 25
/** Kısa tutulur: bekleyen istekler yazma döngüsünde aç kalmasın. */
const WRITE_BURST_MS = 10
const SLOW_TX_MS = 1_000
const MAX_WAITING_PER_CALLER = 10
const MAX_WAITING = 500
/** Hazırlanmış komut önbelleği dolunca boşaltılır (metni değişken aramalar belleği büyütmesin). */
const MAX_STATEMENTS = 1_000
/** Salt okunur bağlantıda bekleme eşzamanlıdır: kısa tutulur. */
const READ_BUSY_MS = 200

const MESSAGES = {
  no_authority: 'write refused: the flow has not declared its authority',
  authority_misuse: 'authority must be declared once per flow, as recheck or public',
  tx_closed: 'query refused: its transaction is already closed',
  sibling_savepoint: 'query refused: an inner transaction is open in this scope',
  tx_nesting: 'transaction refused: not allowed inside this transaction',
  tx_aborted: 'transaction rolled back: an earlier error in it was swallowed',
  write_outside_tx: 'write refused: no write transaction is open',
  external_in_tx: 'external call refused inside a transaction',
  queue_timeout: 'write queue wait timed out',
  db_closed: 'query refused: the data layer is closed',
  sync_callback: 'transaction callback did not return a promise',
} as const
export type DbLayerCode = keyof typeof MESSAGES

export class DbLayerError extends Error {
  constructor(
    readonly code: DbLayerCode,
    options?: ErrorOptions,
  ) {
    super(MESSAGES[code], options)
    this.name = 'DbLayerError'
  }
}

/* ---------- akış ve işlem bağlamı ---------- */

interface Flow {
  authority: Authority | null
  signal: AbortSignal | undefined
  committed: boolean
  /** spec-0044: kuyruktan gelen satırın ajan beyanı zamanı. */
  queued?: QueuedClaim
}

interface Frame {
  name: string
  poison: { error: unknown } | null
  /** En dış COMMIT'ten sonra koşacaklar; çerçeve geri alınırsa düşer (K6). */
  after: Array<() => void>
}

/** Bağlantı ve ona ait hazırlanmış komutlar. */
interface Link {
  conn: Db
  statements: Map<string, Statement>
}
const link = (conn: Db): Link => ({ conn, statements: new Map() })
const openReader = (writer: Db): Db => openDatabase(writer.name, { readonly: true, busyTimeoutMs: READ_BUSY_MS })

interface Transaction {
  link: Link
  closed: boolean
  readonly: boolean
  critical: boolean
  startedAt: number
}

interface Scope {
  db: SqliteAsyncDb
  flow: Flow
  tx: Transaction
  /** Aynı işlemde kapsayan `tx`. */
  parent: Scope | null
  /** Bağlamda bir önceki kapsam (başka bağlantının işlemi olabilir). */
  prev: Scope | null
  aux: boolean
  frame: Frame
  child: { done: Promise<void> } | null
  /** `fn` bitti: bu kapsamdan yeni komut alınmaz. */
  ended: boolean
  tail: Promise<void>
}

interface Store {
  flow: Flow
  scope: Scope | null
}

interface Slot {
  cls: WaitClass
  caller: string | undefined
  waiting: boolean
  expired: boolean
  grant: (() => void) | null
  refuse: (() => void) | null
  /** Süre ve bağlantı izlemesini bırakır. */
  settle: () => void
  left: Promise<void>
  resolveLeft: () => void
}

/* ---------- izleme kancası (Ek C) ---------- */

/** Yalnız gözler. `tx`: açık yazma işleminin kimliği (yoksa null); ilk `query` başlangıcıdır. `end`: işlem kapanışı (COMMIT’ten önce) ya da geri alma. */
export interface Trace {
  query(flow: object | null, sql: string, tx: object | null): void
  end(tx: object, committed: boolean): void
}
let trace: Trace | null = null
export function setTrace(t: Trace | null): void {
  if (t && process.env.NODE_ENV === 'production') throw new Error('SqliteAsyncDb trace is refused in production')
  trace = t
}
const writeTx = (s: Scope | null): Transaction | null => (s && !s.tx.readonly ? s.tx : null)

const als = new AsyncLocalStorage<Store | undefined>()
const instances = new WeakSet<Db>()

const noop = (): void => undefined
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = noop
  const promise = new Promise<void>((r) => (resolve = r))
  return { promise, resolve }
}

/** Yeni akış açar. `null`: istek bağlamı, yetkisi sonra `declareAuthority` ile bildirilir. */
export function runInContext<R>(authority: Authority | null, fn: () => Promise<R>, opts?: { signal?: AbortSignal | undefined }): Promise<R>
export function runInContext<R>(authority: Authority | null, fn: () => R, opts?: { signal?: AbortSignal | undefined }): R
export function runInContext<R>(authority: Authority | null, fn: () => R, opts: { signal?: AbortSignal | undefined } = {}): R {
  return als.run({ flow: { authority, signal: opts.signal, committed: false }, scope: als.getStore()?.scope ?? null }, fn)
}

/** Yalnız recheck ya da public, akış başına bir kez. */
export function declareAuthority(authority: Authority): void {
  const flow = als.getStore()?.flow
  if (!flow || flow.authority || authority.kind === 'system') throw new DbLayerError('authority_misuse')
  flow.authority = authority
}

export interface QueuedClaim {
  at: string
  agentId: string
}

/** spec-0044: beyan bu akışa bağlanır; denetim servisi okur. */
export function claimQueuedAt(at: string, agentId: string): void {
  const flow = als.getStore()?.flow
  if (flow) flow.queued = { at, agentId }
}
export const queuedClaim = (): QueuedClaim | undefined => als.getStore()?.flow.queued
export const currentAuthority = (): Authority | null => als.getStore()?.flow.authority ?? null
export const currentSignal = (): AbortSignal | undefined => als.getStore()?.flow.signal

/** Ağ, dış süreç ve scrypt çağrılarının başında durur: açık işlem içinden çağrılırsa hata verir ve çerçeveyi bozar. */
export function assertOutsideTx(name: string): void {
  for (let s = als.getStore()?.scope ?? null; s; s = s.prev) if (!s.tx.closed) throw s.db.violation('external_in_tx', s, { external: name })
}

/** `fn`'i her akış ve işlem bağlamının dışında koşar (K6). */
export const detached = <R>(db: AsyncDb, fn: () => R): R => (db.isOff('K6') ? fn() : als.run(undefined, fn))

/* ---------- SQLite uygulaması ---------- */

const TX_CONTROL = /^\s*(BEGIN|COMMIT|END|ROLLBACK\s+TO|ROLLBACK|SAVEPOINT|RELEASE)\b\s*(?:SAVEPOINT\s+)?(\w*)/i
type Kind = 'get' | 'all' | 'run'

export class SqliteAsyncDb implements AsyncDb {
  /** Katman hatalarının sayısı (dur/devam ölçütü ve günlük için). */
  readonly counts: Partial<Record<DbLayerCode | 'write_busy', number>> = {}
  private readonly writer: Link
  private reader: Link | null
  /** Süren en dış okuma işlemleri; her söz bağlantısı kapanınca çözülür. */
  private readonly reading = new Set<Promise<void>>()
  private closed = false
  private readonly ownsReader: boolean
  private readonly queue: Slot[] = []
  private readonly log: Logger | undefined
  private readonly test: AsyncDbTestOptions
  private shared: Scope | null = null
  private closing = false
  private names = 0
  /** Olay döngüsü dönünce null olur; işlem sürerken döndüyse süre dolmuş sayılır. */
  private burstStart: number | null = null

  constructor(
    private readonly conn: Db,
    opts: SqliteAsyncDbOptions = {},
  ) {
    if (opts.test && process.env.NODE_ENV === 'production') throw new Error('SqliteAsyncDb test options are refused in production')
    if (instances.has(conn)) throw new Error('SqliteAsyncDb already exists for this connection')
    this.log = opts.logger
    this.writer = link(conn)
    this.reader = opts.read ? link(opts.read) : null
    this.ownsReader = !opts.read
    // Kilit beklemesi olay döngüsünü durdurmaz: BEGIN hemen döner, yeniden deneme `begin` içindedir.
    conn.pragma('busy_timeout = 0')
    this.test = opts.test ?? {}
    instances.add(conn)
  }

  isOff(k: BridgeCondition): boolean {
    return this.test.off?.includes(k) ?? false
  }

  /* ----- sorgular ----- */

  async get(sql: string, params?: Params): Promise<unknown> {
    return this.read('get', sql, params)
  }

  async all(sql: string, params?: Params): Promise<unknown[]> {
    return (await this.read('all', sql, params)) as unknown[]
  }

  async run(sql: string, params?: Params): Promise<{ changes: number }> {
    const s = this.current()
    if (!s) return this.outermost(() => this.run(sql, params), {})
    trace?.query(s.flow, sql, writeTx(s))
    return (await this.command(s, 'run', sql, params)) as { changes: number }
  }

  private async read(kind: 'get' | 'all', sql: string, params: Params | undefined): Promise<unknown> {
    const s = this.current()
    // Burada (sıraya girmeden önce): çağıranın yığını ancak bu eşzamanlı adımda görünür.
    trace?.query(als.getStore()?.flow ?? null, sql, writeTx(s))
    if (s) return this.command(s, kind, sql, params)
    await this.test.delay?.()
    return this.execute(this.readLink(), kind, sql, params, false)
  }

  private readLink(): Link {
    if (this.closed) throw this.fail('db_closed')
    return (this.reader ??= link(openReader(this.conn)))
  }

  /** İşlem içindeki komut: çağrı sırasıyla koşar, hatası çerçeveyi bozar. */
  private command(s: Scope, kind: Kind, sql: string, params: Params | undefined): Promise<unknown> {
    this.check(s)
    const f = s.frame
    // eslint-disable-next-line tabtab/promise-handled -- komut sırası: söz çağırana döner, `tail` aynısını zincirler
    const p = s.tail.then(async () => {
      await this.test.delay?.()
      if (s.tx.closed && !this.isOff('K2')) throw this.violation('tx_closed', s)
      if (f.poison) throw this.fail('tx_aborted', f.poison.error)
      try {
        return this.execute(s.tx.link, kind, sql, params, !s.tx.readonly)
      } catch (error) {
        f.poison ??= { error }
        throw error
      }
    })
    // eslint-disable-next-line tabtab/promise-handled -- sıra kuyruğu bilerek beklenmez; hata `p` ile çağırana gider
    s.tail = p.then(noop, noop)
    return p
  }

  private execute(on: Link, kind: Kind, sql: string, params: Params | undefined, write: boolean): unknown {
    if (TX_CONTROL.test(sql)) throw this.fail('tx_nesting')
    let st = on.statements.get(sql)
    if (!st) {
      if (on.statements.size >= MAX_STATEMENTS) on.statements.clear()
      on.statements.set(sql, (st = on.conn.prepare(sql)))
    }
    if (!write && !st.readonly) throw this.fail('write_outside_tx')
    const args = params === undefined ? [] : [params]
    if (kind === 'run') return { changes: st.run(...args).changes }
    return kind === 'get' ? st.get(...args) : st.all(...args)
  }

  /* ----- işlemler ----- */

  async tx<R>(fn: () => Promise<R>, opts: TxOptions = {}): Promise<R> {
    const s = this.current()
    return s ? this.nested(s, fn, opts) : this.outermost(fn, opts)
  }

  async readTx<R>(fn: () => Promise<R>): Promise<R> {
    const s = this.current()
    if (s) {
      this.check(s)
      return fn()
    }
    const flow = als.getStore()?.flow ?? { authority: null, signal: undefined, committed: false }
    if (this.closed) throw this.fail('db_closed')
    // Kendi bağlantısı: tek anlık görüntü; yazanları engellemez, onlarca engellenmez.
    const { promise, resolve } = deferred()
    this.reading.add(promise)
    try {
      const own = link(openReader(this.conn))
      try {
        own.conn.exec('BEGIN')
        return await this.perform(this.transaction(own, { readonly: true, critical: false }), flow, false, fn)
      } finally {
        own.conn.close()
      }
    } finally {
      this.reading.delete(promise)
      resolve()
    }
  }

  private async outermost<R>(fn: () => Promise<R>, opts: TxOptions): Promise<R> {
    const outside = this.test.outsideContext
    const flow = als.getStore()?.flow ?? (outside ? { authority: outside, signal: undefined, committed: false } : null)
    const auth = flow?.authority
    if (!flow || !auth) throw this.fail('no_authority')
    const slot = await this.enter(flow, auth, opts)
    try {
      const tx = await this.begin({ readonly: false, critical: opts.critical === true }, () => {
        if (slot.expired) throw this.refusal(flow, slot.cls)
      })
      slot.settle()
      if (this.burstStart === null) {
        this.burstStart = performance.now()
        setImmediate(() => (this.burstStart = null))
      }
      // İlk komut yetkidir (R-4): sırada beklerken iptal ya da bakım bu işlemi 0 satırla bitirir.
      const recheck = auth.kind !== 'system' && !opts.aux && (opts.critical || !flow.committed) ? auth.run : undefined
      // Geri alınan işlem sayacı da geri alır; ilk COMMIT'ten sonraki işlem sayılmaz.
      const charge = auth.kind === 'recheck' && !opts.aux && !flow.committed ? auth.charge : undefined
      try {
        return await this.perform(tx, flow, opts.aux === true, async () => {
          await recheck?.()
          await charge?.()
          if (opts.deferForeignKeys) this.conn.pragma('defer_foreign_keys = ON')
          return fn()
        })
      } finally {
        // Her işlemde tur vermek sıradaki her yazmayı bir tur bekletirdi; yalnız kesintisiz süre dolunca verilir, HTTP aç kalmaz.
        if (this.burstStart === null || performance.now() - this.burstStart >= WRITE_BURST_MS) await new Promise((r) => setImmediate(r))
      }
    } finally {
      this.leave(slot)
    }
  }

  private async nested<R>(outer: Scope, fn: () => Promise<R>, opts: TxOptions): Promise<R> {
    this.check(outer)
    if (outer.tx.readonly || (opts.critical && !outer.tx.critical) || (outer.aux && !opts.aux) || opts.deferForeignKeys) throw this.violation('tx_nesting', outer)
    const name = `a${++this.names}`
    const s = this.scope(outer.tx, outer.flow, outer, opts.aux === true, name)
    const { promise, resolve } = deferred()
    const mine = { done: promise }
    outer.child = mine
    try {
      await outer.tail
      await this.test.delay?.()
      if (outer.tx.closed && !this.isOff('K2')) throw this.violation('tx_closed', outer)
      const before = outer.frame
      if (before.poison) throw this.fail('tx_aborted', before.poison.error)
      const { conn } = outer.tx.link
      conn.exec(`SAVEPOINT ${name}`)
      try {
        const value = await this.settle(s, fn)
        conn.exec(`RELEASE ${name}`)
        before.after.push(...s.frame.after)
        return value
      } catch (e) {
        if (!s.tx.closed) conn.exec(`ROLLBACK TO ${name}; RELEASE ${name}`)
        throw e
      }
    } finally {
      if (outer.child === mine) outer.child = null
      resolve()
    }
  }

  /** `fn`'i kapsamında koşar; açık iç işlemi ve bekleyen komutları bitirir, yutulan hatayı `tx_aborted` yapar. */
  private async settle<R>(s: Scope, fn: () => Promise<R>): Promise<R> {
    let out: { value: R } | { error: unknown }
    try {
      out = { value: await this.within(s, fn) }
    } catch (error) {
      out = { error }
    }
    if (s.child && 'value' in out) this.violation('tx_nesting', s)
    s.ended = true
    while (s.child) await s.child.done
    await s.tail
    if ('error' in out) throw out.error
    const { poison } = s.frame
    if (poison) throw this.fail('tx_aborted', poison.error)
    return out.value
  }

  private async within<R>(s: Scope, fn: () => Promise<R>): Promise<R> {
    // eslint-disable-next-line tabtab/promise-handled -- Node `als.run` imzası geneldir; söz çağırana olduğu gibi döner
    if (!this.test.sharedContext) return als.run({ flow: s.flow, scope: s }, fn)
    const before = this.shared
    this.shared = s
    try {
      return await fn()
    } finally {
      this.shared = before
    }
  }

  private async perform<R>(tx: Transaction, flow: Flow, aux: boolean, fn: () => Promise<R>): Promise<R> {
    const s = this.scope(tx, flow, null, aux, 'root')
    try {
      const value = await this.settle(s, fn)
      if (!tx.readonly) trace?.end(tx, true)
      tx.link.conn.exec('COMMIT')
      this.closeTx(tx)
      if (!aux && !tx.readonly) flow.committed = true
      for (const cb of s.frame.after) detached(this, cb)
      return value
    } catch (e) {
      if (!tx.closed) this.rollback(tx)
      throw e
    }
  }

  private scope(tx: Transaction, flow: Flow, parent: Scope | null, aux: boolean, name: string): Scope {
    // eslint-disable-next-line tabtab/promise-handled -- boş komut kuyruğunun başlangıç değeri
    return { db: this, flow, tx, parent, prev: als.getStore()?.scope ?? null, aux, frame: { name, poison: null, after: [] }, child: null, ended: false, tail: Promise.resolve() }
  }

  private transaction(on: Link, kind: Pick<Transaction, 'readonly' | 'critical'>): Transaction {
    return { ...kind, link: on, closed: false, startedAt: performance.now() }
  }

  /** Yazma işlemini açar; başka süreç kilidi tutuyorsa olay döngüsünü durdurmadan yeniden dener. */
  private async begin(kind: Pick<Transaction, 'readonly' | 'critical'>, assertAlive: () => void): Promise<Transaction> {
    for (;;) {
      assertAlive()
      if (this.tryBegin()) return this.transaction(this.writer, kind)
      await new Promise((r) => setTimeout(r, LOCK_RETRY_MS))
    }
  }

  private tryBegin(): boolean {
    try {
      this.conn.exec('BEGIN IMMEDIATE')
      return true
    } catch (e) {
      if (String((e as { code?: unknown }).code).startsWith('SQLITE_BUSY')) return false
      throw e
    }
  }

  private rollback(tx: Transaction): void {
    trace?.end(tx, false)
    try {
      if (tx.link.conn.inTransaction) tx.link.conn.exec('ROLLBACK')
    } finally {
      this.closeTx(tx)
    }
  }

  private closeTx(tx: Transaction): void {
    tx.closed = true
    if (this.shared?.tx === tx) this.shared = null
    const ms = Math.round(performance.now() - tx.startedAt)
    if (ms > SLOW_TX_MS) this.log?.warn({ ms }, 'slow transaction')
  }

  /* ----- sıra (R-3) ----- */

  private async enter(flow: Flow, auth: Authority, opts: TxOptions): Promise<Slot> {
    const fallback: WaitClass = opts.aux || flow.committed || auth.kind === 'system' ? 'guvenlik' : 'istek'
    // İlk COMMIT'ten sonra asıl yazma 5 sn sınıfına inemez (REQ-5).
    const cls = flow.committed && !opts.aux ? 'guvenlik' : (opts.cls ?? fallback)
    const { caller } = auth
    // Kopan istek yalnız 5 sn sınıfında sıradan çıkar: iptal, ret kaydı ve anahtar kapama kaybolmaz.
    const signal = cls === 'istek' ? flow.signal : undefined
    if (this.closing || signal?.aborted) throw this.refusal(flow, cls)
    if (cls === 'istek') {
      const waiting = this.queue.filter((x) => x.waiting && x.cls === 'istek')
      if (waiting.length >= MAX_WAITING || (caller !== undefined && waiting.filter((x) => x.caller === caller).length >= MAX_WAITING_PER_CALLER)) throw this.refusal(flow, cls)
    }
    const { promise, resolve } = deferred()
    const expire = (): void => {
      slot.expired = true
      slot.refuse?.()
    }
    const timer = setTimeout(expire, WAIT_MS[cls])
    signal?.addEventListener('abort', expire)
    const slot: Slot = {
      cls,
      caller,
      waiting: true,
      expired: false,
      grant: null,
      refuse: null,
      settle: () => {
        slot.waiting = false
        clearTimeout(timer)
        signal?.removeEventListener('abort', expire)
      },
      left: promise,
      resolveLeft: resolve,
    }
    this.queue.push(slot)
    if (this.queue.length > 1) {
      const granted = await new Promise<boolean>((r) => {
        slot.grant = () => r(true)
        slot.refuse = () => r(false)
      })
      slot.refuse = null
      if (!granted) {
        this.leave(slot)
        throw this.refusal(flow, cls)
      }
    }
    return slot
  }

  private leave(slot: Slot): void {
    slot.settle()
    const i = this.queue.indexOf(slot)
    this.queue.splice(i, 1)
    slot.resolveLeft()
    if (i === 0) this.queue[0]?.grant?.()
  }

  /** İlk COMMIT'ten sonra `write_busy` dönmez (REQ-5): istemci onu "hiçbir şey yazılmadı" diye okur. */
  private refusal(flow: Flow, cls: WaitClass): Error {
    if (flow.committed) return this.fail('queue_timeout')
    this.counts.write_busy = (this.counts.write_busy ?? 0) + 1
    this.log?.[cls === 'guvenlik' ? 'error' : 'warn']({ cls }, 'write queue refused a write')
    return new AppError(503, 'write_busy', 'Write queue is busy; retry', 'The server is busy; retry the request.', {}, { 'retry-after': '1' })
  }

  async close(): Promise<void> {
    this.closing = true
    while (this.queue.length > 0) await this.queue.at(-1)!.left
    while (this.reading.size > 0) await Promise.all(this.reading)
    if (this.ownsReader) this.reader?.conn.close()
    this.closed = true
  }

  /* ----- bağlam ----- */

  inTx(): boolean {
    const s = this.peek()
    return s !== null && s.flow === this.flowOf(s) && !s.tx.closed && !s.ended
  }

  externalEffect(): void {
    const flow = als.getStore()?.flow
    if (flow) flow.committed = true
  }

  hasCommitted(): boolean {
    return als.getStore()?.flow.committed ?? false
  }

  bridgedTx(): object | null {
    return !this.isOff('K4') && this.inTx() ? this.peek()!.tx : null
  }

  afterCommit(fn: () => void): boolean {
    if (this.isOff('K6') || !this.inTx()) return false
    this.peek()!.frame.after.push(fn)
    return true
  }

  /** Bağlamda bu bağlantıya ait en yakın kapsam. */
  private peek(): Scope | null {
    if (this.test.sharedContext) return this.shared
    for (let s = als.getStore()?.scope ?? null; s; s = s.prev) if (s.db === this) return s
    return null
  }

  private flowOf(s: Scope): Flow | undefined {
    return this.test.sharedContext ? s.flow : als.getStore()?.flow
  }

  /** Bu akışın kapsamı; işlem dışındaysa null. Açık işlem içinden başlatılan yeni akış sırayı beklerse kilitlenirdi: hata. */
  private current(): Scope | null {
    const s = this.peek()
    if (!s || s.flow === this.flowOf(s)) return s
    if (!s.tx.closed) throw this.violation('tx_nesting', s)
    return null
  }

  private check(s: Scope): void {
    if (!this.isOff('K2')) {
      if (s.tx.closed || s.ended) throw this.violation('tx_closed', s)
      if (s.child) throw this.violation('sibling_savepoint', s)
    }
    const { poison } = s.frame
    if (poison) throw this.fail('tx_aborted', poison.error)
  }

  private fail(code: DbLayerCode, cause?: unknown, fields: object = {}): DbLayerError {
    this.counts[code] = (this.counts[code] ?? 0) + 1
    this.log?.error({ code, ...fields }, 'db layer error')
    return new DbLayerError(code, cause === undefined ? undefined : { cause })
  }

  /** Katmanın kendi hatası: yutulsa da işlem geçmesin diye açık olan en yakın çerçeveyi bozar. */
  violation(code: DbLayerCode, scope: Scope, fields: object = {}): DbLayerError {
    const error = this.fail(code, undefined, fields)
    let s: Scope | null = scope
    while (s?.ended) s = s.parent
    if (s && !s.tx.closed) s.frame.poison ??= { error }
    return error
  }
}

export const isThenable = (v: unknown): v is PromiseLike<unknown> => v !== null && typeof v === 'object' && typeof (v as { then?: unknown }).then === 'function'

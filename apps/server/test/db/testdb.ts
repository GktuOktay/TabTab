import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { SqliteAsyncDb, type AsyncDb, type SqliteAsyncDbOptions } from '../../src/db/async.js'
import { openDatabase, type Db } from '../../src/db/connection.js'
import { migrate } from '../../src/db/migrate.js'

/** Servisi doğrudan çağıran testlerin yetkisi: `tempDb({ async: { test: { outsideContext: SYSTEM_TEST } } })`. Gerçek uygulamayı kuran yardımcılar vermez. */
export const SYSTEM_TEST = { kind: 'system', name: 'test' } as const

/** `DB_DELAY=on`: her komuttan önce bir olay döngüsü turu. Başka değer yazım hatasıdır: sessizce gecikmesiz koşmaz. */
function delayed(): (() => Promise<void>) | undefined {
  const mode = process.env.DB_DELAY
  if (!mode) return undefined
  if (mode !== 'on') throw new Error(`DB_DELAY yalnız 'on' olabilir: ${mode}`)
  return () => new Promise<void>((r) => setImmediate(r))
}

/** Veri katmanı. Testler sunucunun durmasını `db.close()` ile anlatır: katmanın açtığı okuma bağlantısı da onunla kapanır. */
export function testAdb(db: Db, opts?: SqliteAsyncDbOptions): SqliteAsyncDb {
  const delay = delayed()
  const adb = new SqliteAsyncDb(db, delay ? { ...opts, test: { delay, ...opts?.test } } : opts)
  const close = db.close.bind(db)
  db.close = () => {
    ;(Reflect.get(adb, 'reader') as { conn: Db } | null)?.conn.close()
    return close()
  }
  return adb
}

/** Geçici dosyalı DB (WAL için gerçek dosya). `cleanup()` kapatır ve siler. */
export function tempDb(opts: { migrated?: boolean; async?: SqliteAsyncDbOptions } = {}): { db: Db; adb: SqliteAsyncDb; dir: string; path: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'tabtab-db-'))
  const path = join(dir, 'tabtab.db')
  const db = openDatabase(path)
  if (opts.migrated !== false) migrate(db)
  const adb = testAdb(db, opts.async)
  return {
    db,
    adb,
    dir,
    path,
    cleanup: () => {
      if (db.open) db.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

/** Bekleyen yazma sayısı (sıranın başındaki dahil). */
export const queued = (adb: AsyncDb): number => (adb as unknown as { queue: unknown[] }).queue.length

export async function until(ok: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms
  while (!ok()) {
    if (Date.now() > end) throw new Error('beklenen durum oluşmadı')
    await new Promise((r) => setTimeout(r, 5))
  }
}

/** Kurulumdan kalan çapa gönderimi bitsin: o da yazma sırasından geçer ve `queued` sayımına girerdi. */
export const anchorsSpooled = (db: Db): Promise<void> => until(() => db.prepare("SELECT 1 FROM audit_anchor WHERE spooled_at IS NULL AND kind IN ('daily', 'sign')").get() === undefined)

/** Başka süreç yerine geçen ikinci bağlantı: yazma kilidini tutar, istenirse o işlemde değişiklik yapıp bırakır. */
export function holdLock(path: string): { sql: (sql: string, ...args: unknown[]) => number; release: () => void } {
  const other = openDatabase(path)
  other.exec('BEGIN IMMEDIATE')
  return {
    sql: (sql, ...args) => other.prepare(sql).run(...args).changes,
    release: () => {
      other.exec('COMMIT')
      other.close()
    },
  }
}

type Handler = (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>
/** Teste özgü rotaları gerçek API eklentisinin içine, onun kancalarıyla kaydeder. `app` başlamadan çağrılır. */
export function addApiRoutes(app: FastifyInstance, routes: Array<{ method: 'GET' | 'POST'; url: string; config: object; handler: Handler }>): void {
  // `onRoute` hemen kurulur (`onRegister` kaydı açılışa ertelenir): eklentinin ilk rotası gelince testinkiler de aynı kapsama girer.
  let added = false
  app.addHook('onRoute', function (this: FastifyInstance) {
    if (added || this.prefix !== '/api/v1') return
    added = true
    for (const r of routes) this.route(r as Parameters<FastifyInstance['route']>[0])
  })
}

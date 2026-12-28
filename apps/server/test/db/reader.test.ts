import { existsSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { runInContext } from '../../src/db/async.js'
import { tempDb } from './testdb.js'

// İki kalıcı bağlantı (spec-0031 T6b, Ek G): yazma sıradan, işlem dışı okuma salt okunur bağlantıdan.

const sys = <R>(fn: () => Promise<R>): Promise<R> => runInContext({ kind: 'system', name: 'test' }, fn)
const open: Array<() => void> = []
afterEach(() => { while (open.length) open.pop()!() })

function env() {
  const t = tempDb()
  open.push(t.cleanup)
  t.db.exec('CREATE TABLE t (v TEXT NOT NULL)')
  return { ...t, add: (v: string) => t.adb.run('INSERT INTO t (v) VALUES (?)', [v]), rows: async () => ((await t.adb.all('SELECT v FROM t ORDER BY rowid')) as Array<{ v: string }>).map((r) => r.v) }
}
function gate() {
  let release = (): void => undefined
  const wait = new Promise<void>((r) => (release = r))
  return { wait, release }
}

describe('okuma bağlantısı', () => {
  it('açık yazma işlemi sürerken okuma eski değeri hemen döner; aynı akış kendi COMMIT\'ini okur', async () => {
    const e = env()
    const g = gate()
    const inside = gate()
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const write = sys(async () => {
      await e.adb.tx(async () => { await e.add('a'); inside.release(); await g.wait })
      return e.rows()
    })
    await inside.wait
    expect(await e.rows()).toEqual([])
    g.release()
    expect(await write).toEqual(['a'])
  })

  it('okuma işlemi, başka akış COMMIT ederken anlık görüntüsünü korur ve yazanı bekletmez', async () => {
    const e = env()
    const g = gate()
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const writing = g.wait.then(() => sys(() => e.add('b')))
    await e.adb.readTx(async () => {
      expect(await e.rows()).toEqual([])
      g.release()
      await writing
      expect(await e.rows()).toEqual([])
    })
    expect(await e.rows()).toEqual(['b'])
  })

  it('işlem dışında `get` ile yazan komut koşmaz', async () => {
    const e = env()
    await expect(sys(() => e.adb.get('INSERT INTO t (v) VALUES (?) RETURNING v', ['a']))).rejects.toMatchObject({ code: 'write_outside_tx' })
    expect(await e.rows()).toEqual([])
  })

  it('paralel okuma işlemleri bağlantı bırakmaz; kapanış okuma işlemini bekler ve -wal/-shm kalmaz', async () => {
    const e = env()
    await sys(() => e.add('a'))
    expect(await Promise.all(Array.from({ length: 5 }, () => e.adb.readTx(() => e.rows())))).toEqual(Array(5).fill(['a']))
    await expect(e.adb.readTx(async () => { throw new Error('dur') })).rejects.toThrow('dur')
    expect(await e.rows()).toEqual(['a'])
    const g = gate()
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const reading = e.adb.readTx(async () => { await g.wait; return e.rows() })
    let done = false
    // eslint-disable-next-line tabtab/promise-handled -- eşzamanlılık sınaması: bilerek başlatılır, sonra beklenir
    const closing = e.adb.close().then(() => (done = true))
    await new Promise((r) => setTimeout(r, 20))
    expect(done).toBe(false)
    g.release()
    expect(await reading).toEqual(['a'])
    await closing
    await expect(e.adb.get('SELECT 1')).rejects.toMatchObject({ code: 'db_closed' })
    // Kendi açtığı bütün bağlantılar kapandıysa son kapanan yazma bağlantısı WAL dosyalarını siler.
    e.db.close()
    expect([existsSync(`${e.path}-wal`), existsSync(`${e.path}-shm`)]).toEqual([false, false])
  })
})

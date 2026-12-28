import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, it } from 'vitest'
import { asSystem, later } from '../helpers.js'
import { b3Env, JPEG, type B3Env } from '../b3/env.js'
import { queued, until } from '../db/testdb.js'

// spec-0031 Y19: sunucu ve ikinci süreç (CLI) aynı baytı paylaşır. İkinci süreç gerçek bir node sürecidir: yazma kilidini alır
// (`releaseAsync` gibi), işaret verilince baytı siler ve kilidi bırakır. Beklemeler işarete bağlıdır.
const OTHER = `
const Database = require(process.argv[1])
const { unlinkSync } = require('node:fs')
const db = new Database(process.argv[2])
db.exec('BEGIN IMMEDIATE')
process.stdout.write('locked')
process.stdin.once('data', () => { unlinkSync(process.argv[3]); db.exec('COMMIT'); db.close(); process.exit(0) })
`

let w: B3Env | undefined
afterEach(async () => {
  await w?.close()
  w = undefined
})

describe('iki süreç, tek bayt', () => {
  it('satırı olan baytsız kayıt kalmaz', { timeout: 20_000 }, async () => {
    const env = (w = await b3Env())
    const p = await env.project('SR')
    const svc = env.env.services.files
    const path = svc.store.path(createHash('sha256').update(JPEG).digest('hex'))
    const upload = () => asSystem(() => svc.upload({ principal: { kind: 'ceo', sessionId: 's', customerView: false }, requestId: null }, { data: JPEG, name: 'a.jpg', kind: 'attachment', project: p.id }))
    const count = (): number => (env.env.db.prepare('SELECT COUNT(*) AS c FROM file').get() as { c: number }).c

    const other = spawn(process.execPath, ['-e', OTHER, createRequire(import.meta.url).resolve('better-sqlite3'), env.env.path, path], { stdio: ['pipe', 'pipe', 'inherit'] })
    try {
      await once(other.stdout, 'data')
      // eslint-disable-next-line tabtab/promise-handled -- bilerek başlatılır, sonra beklenir
      const pending = later(upload).then(() => null, (e: unknown) => e)
      await until(() => existsSync(path) && queued(env.env.adb) >= 1)
      // eslint-disable-next-line tabtab/promise-handled -- söz çağırana döner ve orada beklenir
      const exited = once(other, 'exit')
      other.stdin.write('sil')
      expect((await exited)[0]).toBe(0)
      expect(await pending).toMatchObject({ status: 503, code: 'write_busy' })
      expect(count()).toBe(0)
      // Yeniden deneme baytı yeniden yazar.
      await upload()
      expect(count()).toBe(1)
      expect(existsSync(path)).toBe(true)
    } finally {
      other.kill()
    }
  })
})

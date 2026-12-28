import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { failFirst201 } from '../send-failure.js'
import type { LightMyRequestResponse } from 'fastify'
import { body, type Json } from '../records/env.js'
import type { B3Env } from '../b3/env.js'
import { pair, seed, type Pair } from './fixture.js'

let p: Pair
afterEach(async () => p?.close())

const poll = async (w: B3Env, path: string): Promise<Json> => {
  for (let i = 0; i < 200; i++) {
    const j = body<Json>(await w.ceo('GET', path))
    if (j.state !== 'running') return j
    await new Promise((r) => setTimeout(r, 25))
  }
  throw new Error('iş bitmedi')
}

function multipart(file: Buffer, name: string, fields: Record<string, string> = {}): { payload: Buffer; headers: Record<string, string> } {
  const b = '----xfer' + Math.random().toString(16).slice(2)
  const parts: Buffer[] = []
  for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`))
  parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`), file, Buffer.from(`\r\n--${b}--\r\n`))
  return { payload: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${b}` } }
}

const upload = (w: B3Env, file: Buffer, fields: Record<string, string> = {}): Promise<LightMyRequestResponse> => {
  const m = multipart(file, 'p.tabtab', fields)
  return w.env.req('POST', '/imports', { session: w.session, body: m.payload, headers: m.headers })
}

describe('taşıma uçları (spec-0008 §4)', { timeout: 180_000 }, () => {
  it('uçtan uca: POST /exports → iş + SSE → tek kullanımlık indirme → POST /imports → analiz → apply → kayıtlar görünür', async () => {
    p = await pair()
    const s = await seed(p.src)
    // parola ya da açık şifresiz onayı şart
    const none = await p.src.ceo('POST', '/exports', { body: { projects: [s.project.id] } })
    expect([none.statusCode, body<Json>(none).errors]).toEqual([422, [{ path: 'passphrase', message: 'passphrase_required' }]])
    expect((await p.src.ceo('POST', '/exports', { body: { projects: [s.project.id], passphrase: 'kisa' } })).statusCode).toBe(422)
    expect((await p.src.ceo('POST', '/exports', { body: { projects: ['YOKK'], unencrypted: true } })).statusCode).toBe(404)

    const start = await p.src.ceo('POST', '/exports', { body: { projects: ['SR'], passphrase: 'dogru-parola-1' } })
    expect(start.statusCode, start.body).toBe(202)
    const job0 = body<Json>(start)
    const job = await poll(p.src, `/exports/${job0.id}`)
    expect(job.state, JSON.stringify(job)).toBe('done')
    expect(job.result).toMatchObject({ encrypted: true, projects: [{ code: 'SR' }], files: { count: 1 } })
    // SSE: tamamlanmış iş için tek `done` olayı ile kapanır
    const sse = await p.src.ceo('GET', `/exports/${job0.id}/events`)
    expect(sse.headers['content-type']).toContain('text/event-stream')
    expect(sse.body).toContain('event: done')

    const dl = job.result.downloadPath as string
    const path = dl.replace('/api/v1', '')
    const bad = await p.src.ceo('GET', path.replace(/t=.*/, 't=yanlis'))
    expect(bad.statusCode).toBe(404)
    const got = await p.src.ceo('GET', path)
    expect(got.statusCode).toBe(200)
    expect(got.headers['content-disposition']).toContain('tabtab-SR-')
    const bytes = got.rawPayload
    expect(bytes.length).toBe(job.result.bytes)
    expect((await p.src.ceo('GET', path)).statusCode).toBe(404) // tek kullanımlık

    // içe aktarma: yanlış parola 422, doğru parola analiz
    const wrong = await upload(p.dst, bytes, { passphrase: 'yanlis-parola-1' })
    expect([wrong.statusCode, body<Json>(wrong).errors]).toEqual([422, [{ path: 'passphrase', message: 'wrong_passphrase' }]])
    const noPass = await upload(p.dst, bytes)
    expect(body<Json>(noPass).errors[0].message).toBe('passphrase_required')
    const okUp = await upload(p.dst, bytes, { passphrase: 'dogru-parola-1' })
    expect(okUp.statusCode, okUp.body).toBe(201)
    const sess = body<Json>(okUp)
    expect(sess.analysis.groups.find((g: Json) => g.code === 'SR')).toMatchObject({ defaultAction: 'merge', options: ['merge', 'new', 'skip'] })

    // kuru çalıştırma → iş → hiçbir şey yazılmadı
    const dry = await p.dst.ceo('POST', `/imports/${sess.id}/apply`, { body: { mappings: [], dryRun: true } })
    expect(dry.statusCode, dry.body).toBe(202)
    const dj = await poll(p.dst, `/imports/${sess.id}/job`)
    expect(dj.result.dryRun).toBe(true)
    expect((p.dst.env.db.prepare('SELECT COUNT(*) c FROM project').get() as { c: number }).c).toBe(0)
    // geçersiz eşleme: yeni kod çakışması / geçersiz kod
    expect((await p.dst.ceo('POST', `/imports/${sess.id}/apply`, { body: { mappings: [{ projectId: s.project.id, action: 'new', newCode: 'abc' }] } })).statusCode).toBe(422)

    const real = await p.dst.ceo('POST', `/imports/${sess.id}/apply`, { body: { mappings: [] } })
    expect(real.statusCode, real.body).toBe(202)
    const rj = await poll(p.dst, `/imports/${sess.id}/job`)
    expect(rj.state, JSON.stringify(rj)).toBe('done')
    expect(rj.result.groups.map((g: Json) => g.status)).toEqual(['applied'])
    const list = body<{ items: Array<{ key: string }> }>(await p.dst.ceo('GET', '/issues'))
    expect(list.items.map((i) => i.key).sort()).toEqual((p.src.env.db.prepare('SELECT key FROM issue ORDER BY key').all() as Array<{ key: string }>).map((r) => r.key))
    // oturum uygulamadan sonra düşer
    expect((await p.dst.ceo('GET', `/imports/${sess.id}`)).statusCode).toBe(404)
    // her iki tarafta denetim satırı
    expect(p.src.env.auditRows("action='exportBundle' AND result='ok'")).toHaveLength(1)
    expect(p.dst.env.auditRows("action='importBundle' AND result='ok'").length).toBe(1)
  })

  it('yanıt gönderimi düşerse hazırlanmış oturumun yüklemesi silinmez (F-1)', async () => {
    p = await pair()
    await seed(p.src)
    const start = body<Json>(await p.src.ceo('POST', '/exports', { body: { projects: ['SR'], unencrypted: true } }))
    const job = await poll(p.src, `/exports/${start.id}`)
    const got = await p.src.ceo('GET', (job.result.downloadPath as string).replace('/api/v1', ''))
    const failed = failFirst201()
    await upload(p.dst, got.rawPayload).catch(() => undefined)
    vi.restoreAllMocks()
    expect(failed()).toBe(true)
    // inject, rota catch'indeki `rm` bitmeden dönebilir.
    await new Promise((r) => setTimeout(r, 200))
    expect(readdirSync(join(p.dir, 'dst-transfer')).filter((f) => f.endsWith('.upload'))).toHaveLength(1)
  })

  it('yetki: ajan 403, müşteri görünümünde 404, oturumsuz 401; paket olmayan yükleme 422; boyut sınırı', async () => {
    p = await pair({ TABTAB_IMPORT_MAX_BYTES: '1048576' })
    const s = await seed(p.src)
    const ag = await p.src.agent('ajan-x', ['read', 'write:issues'])
    for (const [m, path] of [['POST', '/exports'], ['GET', '/exports/01J9Z3K8M6Q4W2T7V5X1B0C8DE'], ['POST', '/imports'], ['GET', '/imports/01J9Z3K8M6Q4W2T7V5X1B0C8DE']] as const) {
      const r = await ag.req(m, path, { body: m === 'POST' ? { projects: 'all', unencrypted: true } : undefined })
      expect(r.statusCode, `${m} ${path}`).toBe(403)
    }
    expect((await p.src.env.req('POST', '/exports', { body: { projects: 'all', unencrypted: true } })).statusCode).toBe(401)
    expect((await p.src.ceo('PUT', '/me/customer-view', { body: { on: true } })).statusCode).toBe(200)
    expect((await p.src.ceo('POST', '/exports', { body: { projects: 'all', unencrypted: true } })).statusCode).toBe(404)
    expect((await p.src.ceo('PUT', '/me/customer-view', { body: { on: false } })).statusCode).toBe(200)
    // paket olmayan dosya
    const nb = await upload(p.dst, Buffer.from('bu bir zip değil '.repeat(20)))
    expect([nb.statusCode, body<Json>(nb).errors[0].message]).toEqual([422, 'not_a_bundle'])
    // boyut sınırı (1 MiB)
    const big = await upload(p.dst, Buffer.alloc(1_300_000, 1))
    expect([big.statusCode, body<Json>(big).errors[0].message]).toEqual([422, 'file_too_large'])
    // geçici dosya kalmadı
    const left = await import('node:fs').then((f) => (f.existsSync(`${p.dir}/dst-transfer`) ? f.readdirSync(`${p.dir}/dst-transfer`) : []))
    expect(left).toEqual([])
    void s
  })
})

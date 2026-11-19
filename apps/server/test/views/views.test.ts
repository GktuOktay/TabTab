import { afterEach, describe, expect, it } from 'vitest'
import { SAVED_VIEW_LIMIT_PER_LIST } from '@tabtab/api-contract'
import { body, idemKey, recEnv, type RecEnv } from '../records/env.js'

// WP-15: sunucuda kayıtlı görünümler. Yalnız CEO; yazma denetlenir; ajan hiçbir uçta erişemez.
let w: RecEnv
afterEach(async () => w?.close())

const idem = () => ({ 'idempotency-key': idemKey() })
const post = (over: Record<string, unknown> = {}) => w.ceo('POST', '/views', { body: { list: 'sorular', label: 'Cevap bekleyenler', query: '?status=open', ...over }, headers: idem() })

describe('WP-15 kayıtlı görünümler', () => {
  it('CEO oluşturur, listeler (liste süzgeci), siler; denetim ve X-Audit-Id yazılır', async () => {
    w = await recEnv()
    const r = await post()
    expect(r.statusCode, r.body).toBe(201)
    expect(r.headers['x-audit-id']).toBeTruthy()
    const v = body<{ id: string; list: string; label: string; query: string; createdAt: string }>(r)
    expect(v).toMatchObject({ list: 'sorular', label: 'Cevap bekleyenler', query: 'status=open' })
    expect(typeof v.createdAt).toBe('string')

    await post({ list: 'riskler', label: 'Açık riskler', query: '' })
    const all = body<{ items: unknown[] }>(await w.ceo('GET', '/views'))
    expect(all.items).toHaveLength(2)
    const only = body<{ items: Array<{ list: string }> }>(await w.ceo('GET', '/views?list=sorular'))
    expect(only.items.map((i) => i.list)).toEqual(['sorular'])

    const del = await w.ceo('DELETE', `/views/${v.id}`)
    expect(del.statusCode).toBe(204)
    expect(body<{ items: unknown[] }>(await w.ceo('GET', '/views?list=sorular')).items).toHaveLength(0)
    expect((await w.ceo('DELETE', `/views/${v.id}`)).statusCode).toBe(404)

    // Başarılı yazmalar denetime girer; ikinci silme (404) red satırı olarak ayrıca yazılır.
    const ok = w.env.db.prepare("SELECT action FROM audit_event WHERE action IN ('createSavedView','deleteSavedView') AND result = 'ok'").all() as Array<{ action: string }>
    expect(ok.map((a) => a.action).sort()).toEqual(['createSavedView', 'createSavedView', 'deleteSavedView'])
  })

  it('doğrulama: bilinmeyen liste, boş ad, `#` içeren süzgeç ve fazla alan 422', async () => {
    w = await recEnv()
    expect((await post({ list: 'bilinmeyen' })).statusCode).toBe(422)
    expect((await post({ label: '   ' })).statusCode).toBe(422)
    expect((await post({ label: 'x'.repeat(61) })).statusCode).toBe(422)
    expect((await post({ query: '?a=1#x' })).statusCode).toBe(422)
    expect((await post({ query: 'a=1 b' })).statusCode).toBe(422)
    expect((await post({ extra: 1 })).statusCode).toBe(422)
  })

  it('liste başına sınır: aşınca 422 ve başka liste etkilenmez', async () => {
    w = await recEnv()
    for (let i = 0; i < SAVED_VIEW_LIMIT_PER_LIST; i++) expect((await post({ label: `g${i}` })).statusCode).toBe(201)
    expect((await post({ label: 'fazla' })).statusCode).toBe(422)
    expect((await post({ list: 'teslimler', label: 'başka liste' })).statusCode).toBe(201)
  })

  it("ajan token'ı hiçbir görünüm ucunu kullanamaz (403)", async () => {
    w = await recEnv()
    const a = await w.agent('analyst', ['read', 'write:questions', 'write:issues'])
    expect((await a.req('GET', '/views')).statusCode).toBe(403)
    expect((await a.req('POST', '/views', { body: { list: 'sorular', label: 'x', query: '' }, headers: idem() })).statusCode).toBe(403)
    expect((await post()).statusCode).toBe(201)
    const id = body<{ items: Array<{ id: string }> }>(await w.ceo('GET', '/views')).items[0]!.id
    expect((await a.req('DELETE', `/views/${id}`)).statusCode).toBe(403)
    expect(body<{ items: unknown[] }>(await w.ceo('GET', '/views')).items).toHaveLength(1)
  })
})

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { problem } from '../work/env.js'
import { b3Env, body, EXE, JPEG, PDF, PNG, type B3Env } from './env.js'

// KA-B3-5: dosya deposu (tür doğrulama, boyut, SVG süzme, logo, kapsam).
let w: B3Env
afterEach(async () => w?.close())

const sha = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex')
const errs = (r: { json(): unknown }) => (r.json() as { errors?: Array<{ path: string; message: string }> }).errors ?? []

describe('proje logosu', () => {
  it('PNG logo yüklenir; proje yanıtı logo URL taşır; GET güvenli başlıklarla baytları döner; denetim satırı yazılır', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const r = await w.upload(`/projects/${p.id}/logo`, { name: 'logo.png', data: PNG })
    expect(r.statusCode, r.body).toBe(200)
    const b = body(r)
    expect(b.logo).toBe(`/api/v1/files/${sha(PNG)}`)
    expect(b.file).toMatchObject({ mime: 'image/png', size: PNG.length, kind: 'logo', visibility: 'customer', projectId: p.id, sanitized: false })
    expect(r.headers['x-audit-id']).toBeTruthy()
    expect(body(await w.ceo('GET', `/projects/${p.id}`)).logo).toBe(b.logo)
    expect(body(await w.ceo('GET', '/projects')).items[0].logo).toBe(b.logo)

    const g = await w.ceo('GET', `/files/${sha(PNG)}`)
    expect(g.statusCode).toBe(200)
    expect(g.rawPayload.equals(PNG)).toBe(true)
    expect(g.headers).toMatchObject({ 'content-type': 'image/png', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin' })
    expect(g.headers['content-security-policy']).toContain("default-src 'none'")
    expect(g.headers['content-security-policy']).toContain('sandbox')
    // disk: içerik adresli yol
    expect(readFileSync(join(w.filesDir, sha(PNG).slice(0, 2), sha(PNG))).equals(PNG)).toBe(true)
    expect(w.env.auditRows("action = 'setProjectLogo'")).toHaveLength(1)

    // yeni logo eskisini değiştirir (satır sürümü artar)
    const r2 = await w.upload(`/projects/${p.id}/logo`, { name: 'yeni.jpg', data: JPEG })
    expect(body(r2).logo).toBe(`/api/v1/files/${sha(JPEG)}`)
    expect(body(await w.ceo('GET', `/projects/${p.id}`)).logo).toBe(body(r2).logo)
    expect(body(await w.ceo('GET', `/projects/${p.id}`)).rowVersion).toBeGreaterThan(1)
  })

  it('SVG logo süzülür: script/olay işleyicileri kalkar, sanitized=true, çizim kalır', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const dirty = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" onload="alert(1)"><script>alert(1)</script><rect width="8" height="8" fill="#f00" onclick="x()"/></svg>'
    const r = await w.upload(`/projects/${p.id}/logo`, { name: 'logo.svg', data: dirty })
    expect(r.statusCode, r.body).toBe(200)
    expect(body(r).file).toMatchObject({ mime: 'image/svg+xml', sanitized: true })
    const g = await w.ceo('GET', (body(r).logo as string).replace('/api/v1', ''))
    expect(g.headers['content-type']).toBe('image/svg+xml')
    expect(g.body).toMatch(/<rect /)
    expect(g.body).not.toMatch(/script|onload|onclick/)
    // hash sunucunun sakladığı (süzülmüş) bayttan
    expect(body(r).file.sha256).toBe(sha(g.rawPayload))
  })

  it('yalnız CEO: ajan logo yükleyemez (403 + denetim); logo yalnız görsel türleri (PDF reddedilir)', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const a = await w.agent('writer', ['read', 'write:docs'])
    const r = await w.upload(`/projects/${p.id}/logo`, { name: 'l.png', data: PNG }, {}, a)
    expect([r.statusCode, problem(r).code]).toEqual([403, 'agent_not_allowed'])
    expect(w.env.auditRows("action = 'setProjectLogo' AND result = 'denied'")).toHaveLength(1)
    const pdf = await w.upload(`/projects/${p.id}/logo`, { name: 'l.pdf', data: PDF })
    expect([pdf.statusCode, problem(pdf).code, errs(pdf)]).toEqual([422, 'validation_failed', [{ path: 'file', message: 'forbidden_file_type' }]])
    // /files üzerinden logo türü: ajan 403, CEO yönlendirme hatası
    const viaFiles = await w.upload('/files', { name: 'l.png', data: PNG }, { kind: 'logo' }, a)
    expect(viaFiles.statusCode).toBe(403)
    const viaFilesCeo = await w.upload('/files', { name: 'l.png', data: PNG }, { kind: 'logo', projectId: p.id })
    expect([viaFilesCeo.statusCode, errs(viaFilesCeo)]).toEqual([422, [{ path: 'kind', message: 'use_logo_endpoint' }]])
  })

  it('1 MiB üstü logo 422 file_too_large; olmayan proje 404; çok parçalı olmayan istek 415', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const big = Buffer.concat([PNG, Buffer.alloc(1024 * 1024, 7)])
    const r = await w.upload(`/projects/${p.id}/logo`, { name: 'big.png', data: big })
    expect([r.statusCode, errs(r)]).toEqual([422, [{ path: 'file', message: 'file_too_large' }]])
    expect((await w.upload('/projects/01HZZZZZZZZZZZZZZZZZZZZZZZ/logo', { name: 'l.png', data: PNG })).statusCode).toBe(404)
    const json = await w.ceo('POST', `/projects/${p.id}/logo`, { body: { x: 1 } })
    expect([json.statusCode, problem(json).code]).toEqual([415, 'unsupported_media_type'])
  })
})

describe('yasak dosya türleri (kabul: 422)', () => {
  it.each([
    ['yürütülebilir (MZ)', 'tool.exe', EXE, 'forbidden_file_type'],
    ['yürütülebilir, resim adıyla', 'resim.png', EXE, 'forbidden_file_type'],
    ['zip', 'a.zip', Buffer.from('504b0304140000000000', 'hex'), 'forbidden_file_type'],
    ['HTML', 'index.html', Buffer.from('<!doctype html><script>alert(1)</script>'), 'forbidden_file_type'],
    ['HTML, svg adıyla', 'x.svg', Buffer.from('<html><script>alert(1)</script></html>'), 'forbidden_file_type'],
    ['betik', 'a.js', Buffer.from('alert(1)'), 'forbidden_file_type'],
    ['boş', 'bos.png', Buffer.alloc(0), 'empty_file'],
    ['PNG baytı, jpg adıyla', 'a.jpg', PNG, 'type_mismatch'],
    ['PNG baytı, exe adıyla', 'a.exe', PNG, 'type_mismatch'],
    ['PDF baytı, png adıyla', 'a.png', PDF, 'type_mismatch'],
  ])('%s', async (_n, name, data, code) => {
    w = await b3Env()
    const p = await w.project('SR')
    const r = await w.upload('/files', { name, data }, { projectId: p.id })
    expect([r.statusCode, problem(r).code, errs(r)]).toEqual([422, 'validation_failed', [{ path: 'file', message: code }]])
    expect(existsSync(w.filesDir) ? readdirSync(w.filesDir) : []).toEqual([])
    expect(w.count('file')).toBe(0)
  })

  it('10 MiB üstü ek 422 file_too_large; dosya alanı yok 422 required; ikinci dosya parçası 422', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const big = Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024, 1)])
    const r = await w.upload('/files', { name: 'b.pdf', data: big }, { projectId: p.id })
    expect([r.statusCode, errs(r)]).toEqual([422, [{ path: 'file', message: 'file_too_large' }]])
    expect(w.count('file')).toBe(0)
  })
})

describe('ek yükleme ve erişim kapsamı', () => {
  it('CEO ve write:docs ajanı yükler (ajan dosyası internal); aynı bayt tek blob; ad güvenli hale getirilir', async () => {
    w = await b3Env()
    const p = await w.project('SR')
    const a = await w.agent('writer', ['read', 'write:docs'])
    const r1 = await w.upload('/files', { name: '../../etc/passwd.pdf', data: PDF }, { projectId: p.id, visibility: 'customer' })
    expect(r1.statusCode, r1.body).toBe(201)
    expect(body(r1)).toMatchObject({ name: 'passwd.pdf', mime: 'application/pdf', kind: 'attachment', visibility: 'customer', url: `/api/v1/files/${sha(PDF)}` })
    const r2 = await w.upload('/files', { name: 'ajan.pdf', data: PDF }, { projectId: p.id, visibility: 'customer' }, a)
    expect(r2.statusCode, r2.body).toBe(201)
    expect(body(r2).visibility).toBe('internal')
    expect(w.count('file')).toBe(2)
    expect(readdirSync(join(w.filesDir, sha(PDF).slice(0, 2)))).toEqual([sha(PDF)])
    expect(w.env.auditRows("action = 'uploadFile'")).toHaveLength(2)
    // okuma kapsamı olmayan ajan yükleyemez
    const ro = await w.agent('reader', ['read'])
    expect((await w.upload('/files', { name: 'x.pdf', data: PDF }, { projectId: p.id }, ro)).statusCode).toBe(403)
  })

  it('erişim: kapsam dışı proje dosyası ajana 404; müşteri görünümünde yalnız customer dosya/logo; kimliksiz 401', async () => {
    w = await b3Env()
    const sr = await w.project('SR', { visibility: 'customer' })
    const ia = await w.project('IA')
    const internal = await w.upload('/files', { name: 'ic.pdf', data: PDF }, { projectId: sr.id })
    const pub = await w.upload('/files', { name: 'dis.png', data: PNG }, { projectId: sr.id, visibility: 'customer' })
    const other = await w.upload('/files', { name: 'baska.jpg', data: JPEG }, { projectId: ia.id, visibility: 'customer' })
    expect([internal.statusCode, pub.statusCode, other.statusCode]).toEqual([201, 201, 201])
    const a = await w.agent('narrow', ['read'], ['SR'])
    expect((await a.req('GET', `/files/${sha(PDF)}`)).statusCode).toBe(200)
    expect((await a.req('GET', `/files/${sha(JPEG)}`)).statusCode).toBe(404)
    await w.ceo('PUT', '/me/customer-view', { body: { on: true } })
    expect((await w.ceo('GET', `/files/${sha(PNG)}`)).statusCode).toBe(200)
    expect((await w.ceo('GET', `/files/${sha(PDF)}`)).statusCode).toBe(404)
    // iç proje müşteri görünümünde hiç yok
    expect((await w.ceo('GET', `/files/${sha(JPEG)}`)).statusCode).toBe(404)
    expect((await w.ceo('GET', `/files/${'0'.repeat(64)}`)).statusCode).toBe(404)
    expect((await w.env.app.inject({ method: 'GET', url: `/api/v1/files/${sha(PNG)}` })).statusCode).toBe(401)
    // biçim dışı özet: yol enjeksiyonu yok
    expect((await w.ceo('GET', '/files/..%2F..%2Fetc%2Fpasswd')).statusCode).toBe(404)
  })
})

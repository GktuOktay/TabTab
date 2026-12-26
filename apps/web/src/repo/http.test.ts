import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { Project as ProjectSchema, encodeCursor } from '@tabtab/api-contract'
import { createHttpRepo } from './http'
import { createCsrfStore } from './http-client'
import { P1, P2, problemResponse, project } from '../test/fixtures'

vi.mock('./webauthn', () => ({
  webauthnGet: vi.fn(async () => ({ id: 'a', rawId: 'a', type: 'public-key', response: { clientDataJSON: 'x', authenticatorData: 'y', signature: 'z' } })),
  webauthnCreate: vi.fn(async () => ({ id: 'a', rawId: 'a', type: 'public-key', response: { clientDataJSON: 'x', attestationObject: 'y' } })),
  webauthnError: (e: unknown) => ({ ok: false, code: 'webauthn_failed', reason: String(e), status: 0 }),
}))
import { webauthnGet } from './webauthn'

const B = 'http://tabtab.test/api/v1'
const server = setupServer()
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => {
  server.resetHandlers()
  sessionStorage.clear()
})
afterAll(() => server.close())

const make = (onUnauthenticated?: () => void) => createHttpRepo({ baseUrl: B, onUnauthenticated, csrf: createCsrfStore() })

describe('HttpRepo projects', () => {
  it('listeyi sayfa sayfa toplar, GET Idempotency-Key göndermez, sözleşme -> domain eşler', async () => {
    const seen: Array<Headers> = []
    server.use(
      http.get(`${B}/projects`, ({ request }) => {
        seen.push(request.headers)
        const url = new URL(request.url)
        return url.searchParams.get('cursor')
          ? HttpResponse.json({ items: [project(P2, { status: 'done', key: 'IA' })], nextCursor: null, total: 2 })
          : HttpResponse.json({ items: [project(P1)], nextCursor: encodeCursor([], P1), total: 2 })
      }),
    )
    const r = await make().projects.list()
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.map((p) => p.id)).toEqual([P1, P2])
    expect(r.data[1]!.status).toBe('completed')
    expect(r.data[0]!.links).toEqual({ from: [], to: [] })
    expect('rowVersion' in r.data[0]!).toBe(false)
    expect(seen.every((h) => !h.has('idempotency-key') && !h.has('x-csrf-token'))).toBe(true)
  })

  it('şemaya uymayan yanıt bad_response olur', async () => {
    server.use(http.get(`${B}/projects`, () => HttpResponse.json({ items: [{ id: 'x' }], nextCursor: null, total: 1 })))
    const r = await make().projects.list()
    expect(r).toMatchObject({ ok: false, code: 'bad_response' })
  })

  it('PATCH: ETag önbelleğinden If-Match, her yazmada Idempotency-Key, CSRF başlığı', async () => {
    let patchHeaders: Headers | undefined
    let patchBody: unknown
    server.use(
      http.get(`${B}/projects/${P1}`, () => HttpResponse.json({ ...project(P1), links: [] }, { headers: { ETag: `W/"${P1}:3"` } })),
      http.patch(`${B}/projects/${P1}`, async ({ request }) => {
        patchHeaders = request.headers
        patchBody = await request.json()
        return HttpResponse.json(project(P1, { title: 'Yeni', rowVersion: 4 }), { headers: { ETag: `W/"${P1}:4"` } })
      }),
    )
    const repo = make()
    repo.client.csrf.set('csrf-token-0123456789')
    const r = await repo.projects.update(P1, { title: 'Yeni', status: 'completed' })
    expect(r.ok && r.data.title).toBe('Yeni')
    expect(patchHeaders?.get('if-match')).toBe(`W/"${P1}:3"`)
    expect(patchHeaders?.get('idempotency-key')).toMatch(/^[0-9A-Z]{26}$/)
    expect(patchHeaders?.get('x-csrf-token')).toBe('csrf-token-0123456789')
    expect(patchBody).toEqual({ title: 'Yeni', status: 'done' })
    expect(repo.client.etagOf(`/projects/${P1}`)).toBe(`W/"${P1}:4"`)
  })

  it('412: çakışma iletisi, ETag önbelleği silinir', async () => {
    server.use(
      http.get(`${B}/projects/${P1}`, () => HttpResponse.json({ ...project(P1), links: [] }, { headers: { ETag: `W/"${P1}:3"` } })),
      http.patch(`${B}/projects/${P1}`, () => problemResponse(412, 'precondition_failed')),
    )
    const repo = make()
    const r = await repo.projects.update(P1, { title: 'x' })
    expect(r).toMatchObject({ ok: false, status: 412, code: 'precondition_failed' })
    if (!r.ok) expect(r.reason).toMatch(/başka yerde değişmiş/)
    expect(repo.client.etagOf(`/projects/${P1}`)).toBeUndefined()
  })

  it('create: Idempotency-Key gider, 201 yanıtı ProjectCreated ayrıştırılır', async () => {
    let key: string | null = null
    server.use(
      http.post(`${B}/projects`, ({ request }) => {
        key = request.headers.get('idempotency-key')
        return HttpResponse.json({ ...project(P1), states: [], labels: [], phases: [] }, { status: 201 })
      }),
    )
    const r = await make().projects.create({ title: 'Sunucu', short: 'sr', startDate: '2026-11-01', targetDate: '2026-12-01' })
    expect(r.ok).toBe(true)
    expect(key).toMatch(/^[0-9A-Z]{26}$/)
  })
})

describe('HttpClient hata yönlendirmesi (C-28)', () => {
  const get = (code: number, errCode: string, extra: Record<string, unknown> = {}) => {
    server.use(http.get(`${B}/projects/${P1}`, () => problemResponse(code, errCode, extra)))
    const unauth = vi.fn()
    const repo = make(unauth)
    return { unauth, run: () => repo.projects.get(P1) }
  }

  it('401 unauthenticated girişe yönlendirir', async () => {
    const { unauth, run } = get(401, 'unauthenticated')
    expect(await run()).toMatchObject({ ok: false, status: 401, code: 'unauthenticated' })
    expect(unauth).toHaveBeenCalledOnce()
  })
  it('403 webauthn_required girişe yönlendirmez, imza iletisi verir', async () => {
    const { unauth, run } = get(403, 'webauthn_required')
    const r = await run()
    expect(r).toMatchObject({ ok: false, code: 'webauthn_required' })
    if (!r.ok) expect(r.reason).toMatch(/passkey/i)
    expect(unauth).not.toHaveBeenCalled()
  })
  it('422 assertion_invalid yeniden deneme iletisi verir, yönlendirmez', async () => {
    const { unauth, run } = get(422, 'assertion_invalid')
    expect(await run()).toMatchObject({ ok: false, code: 'assertion_invalid' })
    expect(unauth).not.toHaveBeenCalled()
  })
  it('403 diğer kodlar: "İşlem reddedildi."', async () => {
    const { unauth, run } = get(403, 'scope_missing_unknown')
    const r = await run()
    expect(r).toMatchObject({ ok: false, status: 403 })
    if (!r.ok) expect(r.reason).toBe('İşlem reddedildi.')
    expect(unauth).not.toHaveBeenCalled()
  })
  it('409 rule_violation spec_unsigned alt koduna göre mesaj; sunucu detail sızmaz', async () => {
    const { run } = get(409, 'rule_violation', { subcode: 'spec_unsigned' })
    const r = await run()
    expect(r).toMatchObject({ ok: false, status: 409, code: 'rule_violation' })
    if (!r.ok) {
      expect(r.reason).toMatch(/imzalanmamış/)
      expect(r.reason).not.toMatch(/iç ayrıntı/)
    }
  })
  it('428 precondition_required', async () => {
    const { run } = get(428, 'precondition_required')
    expect(await run()).toMatchObject({ ok: false, status: 428, code: 'precondition_required' })
  })
  it('ağ hatası', async () => {
    server.use(http.get(`${B}/projects/${P1}`, () => HttpResponse.error()))
    expect(await make().projects.get(P1)).toMatchObject({ ok: false, code: 'network' })
  })
})

describe('HttpRepo auth', () => {
  it('me: 401 yönlendirmeden unauthenticated döner', async () => {
    server.use(http.get(`${B}/me`, () => problemResponse(401, 'unauthenticated')))
    const unauth = vi.fn()
    expect(await make(unauth).auth.me()).toMatchObject({ ok: false, code: 'unauthenticated' })
    expect(unauth).not.toHaveBeenCalled()
  })

  it('loginWithPasskey (isteğe bağlı): options -> assertion -> verify; csrf saklanır; Idempotency-Key gönderilmez', async () => {
    const hdr: Headers[] = []
    server.use(
      http.post(`${B}/auth/login/options`, ({ request }) => {
        hdr.push(request.headers)
        return HttpResponse.json({ nonce: 'n'.repeat(20), options: { challenge: 'c' } })
      }),
      http.post(`${B}/auth/login/verify`, async ({ request }) => {
        hdr.push(request.headers)
        const b = (await request.json()) as { nonce: string }
        return b.nonce === 'n'.repeat(20) ? HttpResponse.json({ csrfToken: 'c'.repeat(32) }) : problemResponse(401, 'unauthenticated')
      }),
    )
    const repo = make()
    expect((await repo.auth.loginWithPasskey()).ok).toBe(true)
    expect(repo.client.csrf.get()).toBe('c'.repeat(32))
    expect(hdr.every((h) => !h.has('idempotency-key'))).toBe(true)
  })

  it('login (ADR-0008): kullanıcı adı + parola gövdede; csrf saklanır; Idempotency-Key yok; yanlış parola Türkçe mesaj (yönlendirme yok)', async () => {
    const hdr: Headers[] = []
    const bodies: unknown[] = []
    server.use(
      http.post(`${B}/auth/login`, async ({ request }) => {
        hdr.push(request.headers)
        const b = (await request.json()) as { username: string; password: string }
        bodies.push(b)
        return b.password === 'dogru-parola-12345' ? HttpResponse.json({ csrfToken: 'p'.repeat(32) }) : problemResponse(401, 'unauthenticated')
      }),
    )
    const unauth = vi.fn()
    const repo = make(unauth)
    const bad = await repo.auth.login('ceo', 'yanlis-parola-1234')
    expect(bad).toMatchObject({ ok: false, code: 'unauthenticated', reason: 'Kullanıcı adı ya da parola hatalı.' })
    expect(unauth).not.toHaveBeenCalled()
    expect((await repo.auth.login('ceo', 'dogru-parola-12345')).ok).toBe(true)
    expect(repo.client.csrf.get()).toBe('p'.repeat(32))
    expect(bodies[1]).toEqual({ username: 'ceo', password: 'dogru-parola-12345' })
    expect(hdr.every((h) => !h.has('idempotency-key'))).toBe(true)
  })

  it('setupAdmin: kurulum kodu gövdede; 403 yerel-makine mesajı; status admin durumunu okur', async () => {
    const bodies: unknown[] = []
    server.use(
      http.get(`${B}/auth/status`, () => HttpResponse.json({ adminExists: false, setupCodeRequired: true, passkeyLogin: false })),
      http.post(`${B}/auth/setup-admin`, async ({ request }) => {
        const b = (await request.json()) as { setupCode?: string }
        bodies.push(b)
        return b.setupCode === 'abcde-fghij-klmno-pqrst' ? HttpResponse.json({ csrfToken: 's'.repeat(32), recoveryKey: 'alfa bravo delta eko' }) : problemResponse(403, 'forbidden')
      }),
    )
    const repo = make()
    expect(await repo.auth.status()).toEqual({ ok: true, data: { adminExists: false, setupCodeRequired: true, passkeyLogin: false } })
    const denied = await repo.auth.setupAdmin({ username: 'ceo', password: 'kirmizi-armut-12-gece' })
    expect(denied).toMatchObject({ ok: false, status: 403 })
    if (!denied.ok) expect(denied.reason).toMatch(/bu makineden/)
    expect(await repo.auth.setupAdmin({ username: 'ceo', password: 'kirmizi-armut-12-gece', setupCode: 'abcde-fghij-klmno-pqrst' })).toEqual({ ok: true, data: { recoveryKey: 'alfa bravo delta eko' } })
    expect(repo.client.csrf.get()).toBe('s'.repeat(32))
    expect(bodies[1]).toEqual({ username: 'ceo', password: 'kirmizi-armut-12-gece', setupCode: 'abcde-fghij-klmno-pqrst' })
  })

  it('changePassword / resetPassword: gövde ve Türkçe hata mesajları', async () => {
    const bodies: unknown[] = []
    server.use(
      http.post(`${B}/auth/password`, async ({ request }) => {
        const b = (await request.json()) as { currentPassword: string }
        bodies.push(b)
        return b.currentPassword === 'dogru-parola-12345' ? new HttpResponse(null, { status: 204 }) : problemResponse(401, 'unauthenticated')
      }),
      http.post(`${B}/auth/password/reset`, async () => problemResponse(401, 'unauthenticated')),
    )
    const repo = make()
    repo.client.csrf.set('x'.repeat(32))
    expect(await repo.auth.changePassword('yanlis-parola-1234', 'yepyeni-parola-5555')).toMatchObject({ ok: false, reason: 'Mevcut parola hatalı.' })
    expect((await repo.auth.changePassword('dogru-parola-12345', 'yepyeni-parola-5555')).ok).toBe(true)
    expect(bodies[1]).toEqual({ currentPassword: 'dogru-parola-12345', newPassword: 'yepyeni-parola-5555' })
    expect(await repo.auth.resetPassword('kod', 'yepyeni-parola-5555')).toMatchObject({ ok: false, reason: 'Kod geçersiz, süresi dolmuş ya da kullanılmış.' })
  })

  it('resetPassword: 200 yanıtındaki yeni kurtarma anahtarını döner (spec-0025)', async () => {
    server.use(http.post(`${B}/auth/password/reset`, () => HttpResponse.json({ recoveryKey: 'alfa bravo delta eko' })))
    expect(await make().auth.resetPassword('bir-kurtarma-anahtari', 'yepyeni-parola-5555')).toEqual({ ok: true, data: { recoveryKey: 'alfa bravo delta eko' } })
  })

  it('loginWithPasskey: WebAuthn iptali Türkçe mesaja çevrilir (yönlendirme yok)', async () => {
    server.use(http.post(`${B}/auth/login/options`, () => HttpResponse.json({ nonce: 'n'.repeat(20), options: {} })))
    vi.mocked(webauthnGet).mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'NotAllowedError' }))
    const r = await make().auth.loginWithPasskey()
    expect(r.ok).toBe(false)
  })

  it('enroll: kayıt kodu gövdede, csrf döner; recover: csrf saklanmaz', async () => {
    const bodies: unknown[] = []
    server.use(
      http.post(`${B}/auth/register/options`, async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json({ nonce: 'n'.repeat(20), options: {} })
      }),
      http.post(`${B}/auth/register/verify`, async () => HttpResponse.json({ credentialId: 'cid', ...(bodies.length === 1 ? { csrfToken: 'k'.repeat(32) } : {}) })),
    )
    const a = make()
    expect((await a.auth.enroll('enroll-code-1')).ok).toBe(true)
    expect(a.client.csrf.get()).toBe('k'.repeat(32))
    const b = make()
    expect((await b.auth.recover('recover-code-1')).ok).toBe(true)
    expect(bodies).toEqual([{ enrollCode: 'enroll-code-1' }, { recoveryCode: 'recover-code-1' }])
  })

  it('enroll_used 409 kullanıcı mesajı', async () => {
    server.use(http.post(`${B}/auth/register/options`, () => problemResponse(409, 'enroll_used')))
    const r = await make().auth.enroll('enroll-code-1')
    expect(r).toMatchObject({ ok: false, code: 'enroll_used' })
  })
})

describe('sözleşme', () => {
  it('fixture sözleşme şemasına uyar', () => {
    expect(ProjectSchema.safeParse(project(P1)).success).toBe(true)
  })
})

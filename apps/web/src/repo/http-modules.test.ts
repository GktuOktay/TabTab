import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { encodeCursor } from '@tabtab/api-contract'
import { createHttpRepo } from './http'
import { createMockRepo } from './mock'
import { toIssuePatch } from './http-modules'
import { QUESTION_STATUS_FROM_API } from './http-map'
import { createCsrfStore } from './http-client'
import { AT, HASH, P1, P2, approvalRec, assertionJson, decision, expectationRec, issueFull, issueSummary, notificationRec, page, problemResponse, question, specRec, uid } from '../test/fixtures'

vi.mock('./webauthn', () => ({
  webauthnGet: vi.fn(async () => ({ id: 'a', rawId: 'a', type: 'public-key', response: { clientDataJSON: 'x', authenticatorData: 'y', signature: 'z' } })),
  webauthnCreate: vi.fn(),
  webauthnError: (e: unknown) => ({ ok: false, code: 'webauthn_cancelled', reason: String(e), status: 0 }),
}))
import { webauthnGet } from './webauthn'

const B = 'http://tabtab.test/api/v1'
const server = setupServer()
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => {
  server.resetHandlers()
  sessionStorage.clear()
  vi.mocked(webauthnGet).mockClear()
})
afterAll(() => server.close())

const make = (onUnauthenticated?: () => void) => {
  const repo = createHttpRepo({ baseUrl: B, onUnauthenticated, csrf: createCsrfStore() })
  repo.client.csrf.set('csrf-token-0123456789')
  return repo
}
const NONCE = 'n'.repeat(24)
const signOptions = (seen?: { body?: unknown }) =>
  http.post(`${B}/sign/options`, async ({ request }) => {
    if (seen) seen.body = await request.json()
    return HttpResponse.json({ nonce: NONCE, challenge: 'Y2hhbGxlbmdl', allowCredentials: [{ id: 'Y3JlZA', type: 'public-key' }], timeout: 120000 })
  })
const ID = { i1: uid(1), i2: uid(2), q1: uid(11), d1: uid(21), s1: uid(31), a1: uid(41), e1: uid(51), n1: uid(61) }

describe('csrf: tek kaynak', () => {
  it('GET /me her çağrıda yeni belirteci saklar; belirteç BroadcastChannel ile diğer sekmeye geçer', async () => {
    let n = 0
    server.use(http.get(`${B}/me`, () => HttpResponse.json({ kind: 'ceo', customerView: false, csrfToken: `csrf-token-${String(++n).padStart(16, '0')}` })))
    const a = createCsrfStore()
    const b = createCsrfStore()
    const repoA = createHttpRepo({ baseUrl: B, csrf: a })
    expect((await repoA.auth.me()).ok).toBe(true)
    expect(a.get()).toBe('csrf-token-0000000000000001')
    expect((await repoA.auth.me()).ok).toBe(true)
    expect(a.get()).toBe('csrf-token-0000000000000002')
    if (typeof BroadcastChannel !== 'undefined') await vi.waitFor(() => expect(b.get()).toBe('csrf-token-0000000000000002'))
    // belirteç sessionStorage'da: sekme yenilenince kaybolmaz
    expect(createCsrfStore().get()).toBe('csrf-token-0000000000000002')
  })

  it('eşzamanlı /me çağrıları tek istekte birleşir', async () => {
    let calls = 0
    server.use(
      http.get(`${B}/me`, async () => {
        calls++
        await new Promise((r) => setTimeout(r, 20))
        return HttpResponse.json({ kind: 'ceo', customerView: false, csrfToken: 'x'.repeat(20) })
      }),
    )
    const repo = createHttpRepo({ baseUrl: B, csrf: createCsrfStore() })
    await Promise.all([repo.auth.me(), repo.auth.me(), repo.auth.me()])
    expect(calls).toBe(1)
  })

  it('belirteç yokken yazma önce /me çağırır; 403 csrf ise belirteç yenilenir ve istek bir kez yeniden denenir', async () => {
    const tokens: Array<string | null> = []
    let me = 0
    server.use(
      http.get(`${B}/me`, () => HttpResponse.json({ kind: 'ceo', customerView: false, csrfToken: me++ === 0 ? 'first-token-0123456789' : 'second-token-012345678' })),
      http.post(`${B}/notifications\\:mark-read`, ({ request }) => {
        tokens.push(request.headers.get('x-csrf-token'))
        return tokens.length === 1 ? problemResponse(403, 'csrf') : HttpResponse.json({ count: 1 })
      }),
    )
    const repo = createHttpRepo({ baseUrl: B, csrf: createCsrfStore() })
    const r = await repo.notifications.markRead(ID.n1)
    expect(r.ok).toBe(true)
    expect(tokens).toEqual(['first-token-0123456789', 'second-token-012345678'])
  })
})

describe('HttpRepo issues', () => {
  it('liste: sayfaları toplar, özet satırı domain Issue olur (ağır alanlar boş)', async () => {
    server.use(
      http.get(`${B}/issues`, ({ request }) => {
        const c = new URL(request.url).searchParams.get('cursor')
        return c ? HttpResponse.json(page([issueSummary(ID.i2, { key: 'SR-2' })])) : HttpResponse.json(page([issueSummary(ID.i1)], encodeCursor([], ID.i1)))
      }),
    )
    const r = await make().issues.list()
    expect(r.ok && r.data.map((i) => i.key)).toEqual(['SR-1', 'SR-2'])
    expect(r.ok && r.data[0]).toMatchObject({ description: '', comments: [], activity: [], links: { from: [], to: [] } })
    expect(r.ok && 'rowVersion' in r.data[0]!).toBe(false)
  })

  it('spec-0043: openDependencies ve task korunur, f.locked sorguya gider', async () => {
    const extra = { openDependencies: { keys: ['SR-9'], hidden: 1 } }
    let locked: string | null = null
    server.use(
      http.get(`${B}/issues`, ({ request }) => ((locked = new URL(request.url).searchParams.get('f.locked')), HttpResponse.json(page([issueSummary(ID.i1, extra)])))),
      http.get(`${B}/issues/${ID.i1}`, () => HttpResponse.json(issueFull(ID.i1, { ...extra, task: { taskCode: 'T-1' } }))),
    )
    const r = await make().issues.page({ 'f.locked': 'true' }, undefined, 10)
    expect(locked).toBe('true')
    expect(r.ok && r.data.items[0]).toMatchObject(extra)
    expect(await make().issues.get(ID.i1)).toMatchObject({ ok: true, data: { ...extra, task: { taskCode: 'T-1' } } })
  })

  it('create: ön yüz alanları REST gövdesine eşlenir (assignees[0], labelIds -> labels, moduleId -> moduleIds)', async () => {
    let body: Record<string, unknown> = {}
    server.use(http.post(`${B}/issues`, async ({ request }) => ((body = (await request.json()) as Record<string, unknown>), HttpResponse.json({ ...issueFull(ID.i1), blockedBy: [] }, { status: 201 }))))
    const r = await make().issues.create({ projectId: P1, title: 'Yeni', description: 'D', assignees: ['qa-engineer'], labelIds: ['l1'], moduleId: 'm1', dueDate: '2026-12-01' })
    expect(r.ok && r.data.id).toBe(ID.i1)
    expect(body).toEqual({ projectId: P1, title: 'Yeni', body: 'D', assignee: 'qa-engineer', labels: ['l1'], moduleIds: ['m1'], due: '2026-12-01' })
  })

  it('update: alan yaması PATCH (If-Match), durum yaması :move; ETag eylem yolunda değil kaynak yolunda tutulur', async () => {
    const seen: Array<{ m: string; ifm: string | null; body: unknown }> = []
    server.use(
      http.get(`${B}/issues/${ID.i1}`, () => HttpResponse.json(issueFull(ID.i1), { headers: { ETag: `W/"${ID.i1}:2"` } })),
      http.patch(`${B}/issues/${ID.i1}`, async ({ request }) => {
        seen.push({ m: 'PATCH', ifm: request.headers.get('if-match'), body: await request.json() })
        return HttpResponse.json({ issue: issueFull(ID.i1, { priority: 'high', rowVersion: 3 }), changed: ['priority'] }, { headers: { ETag: `W/"${ID.i1}:3"` } })
      }),
      http.post(`${B}/issues/${ID.i1}\\:move`, async ({ request }) => {
        seen.push({ m: 'MOVE', ifm: request.headers.get('if-match'), body: await request.json() })
        return HttpResponse.json(issueFull(ID.i1, { status: 'doing', rowVersion: 4 }), { headers: { ETag: `W/"${ID.i1}:4"` } })
      }),
    )
    const repo = make()
    const r = await repo.issues.update(ID.i1, { priority: 'high', status: 'doing', description: 'Yeni metin' })
    expect(r.ok && r.data.status).toBe('doing')
    expect(seen).toEqual([
      { m: 'PATCH', ifm: `W/"${ID.i1}:2"`, body: { body: 'Yeni metin', priority: 'high' } },
      { m: 'MOVE', ifm: `W/"${ID.i1}:3"`, body: { status: 'doing' } },
    ])
    expect(repo.client.etagOf(`/issues/${ID.i1}`)).toBe(`W/"${ID.i1}:4"`)
  })

  it('update: visibility ayrı uca (PATCH /visibility, If-Match kaynak ETag\'i), refs -> specRef, moduleIds tam küme; sonuç güncel GET', async () => {
    const seen: Array<{ m: string; ifm: string | null; body: unknown }> = []
    server.use(
      http.get(`${B}/issues/${ID.i1}`, () => HttpResponse.json(issueFull(ID.i1, { visibility: 'customer', rowVersion: 4 }), { headers: { ETag: `W/"${ID.i1}:4"` } })),
      http.patch(`${B}/issues/${ID.i1}`, async ({ request }) => {
        seen.push({ m: 'PATCH', ifm: request.headers.get('if-match'), body: await request.json() })
        return HttpResponse.json({ issue: issueFull(ID.i1, { rowVersion: 3 }), changed: ['specRef', 'moduleIds'] }, { headers: { ETag: `W/"${ID.i1}:3"` } })
      }),
      http.patch(`${B}/issues/${ID.i1}/visibility`, async ({ request }) => {
        seen.push({ m: 'VIS', ifm: request.headers.get('if-match'), body: await request.json() })
        return HttpResponse.json({ id: ID.i1, visibility: 'customer', rowVersion: 4 }, { headers: { ETag: `W/"${ID.i1}:4"` } })
      }),
    )
    const repo = make()
    const r = await repo.issues.update(ID.i1, { visibility: 'customer', refs: [{ kind: 'spec', id: ID.s1, label: 'spec-0001' }, { kind: 'doc', id: 'd1', label: 'Belge' }], moduleIds: ['m1', 'm2'] })
    expect(r.ok && r.data.visibility).toBe('customer')
    expect(seen).toEqual([
      { m: 'PATCH', ifm: `W/"${ID.i1}:4"`, body: { moduleIds: ['m1', 'm2'], specRef: ID.s1 } },
      { m: 'VIS', ifm: `W/"${ID.i1}:3"`, body: { visibility: 'customer' } },
    ])
    expect(repo.client.etagOf(`/issues/${ID.i1}`)).toBe(`W/"${ID.i1}:4"`)
    // refs içinde spec yoksa bağ kalkar
    seen.length = 0
    await repo.issues.update(ID.i1, { refs: [] })
    expect(seen[0]!.body).toEqual({ specRef: null })
  })

  it('toIssuePatch: atanan tek değer (assignees[0]), yalnız moduleId kümeyi silmez (ayrı alan), moduleIds önceliklidir', () => {
    expect(toIssuePatch({ assignees: ['qa-engineer', 'ceo'], moduleId: 'm1' }).body).toEqual({ assignee: 'qa-engineer', moduleId: 'm1' })
    expect(toIssuePatch({ assignees: [], moduleId: null }).body).toEqual({ assignee: null, moduleId: null })
    expect(toIssuePatch({ moduleId: 'm1', moduleIds: ['a', 'b'] }).body).toEqual({ moduleIds: ['a', 'b'] })
    expect(toIssuePatch({ visibility: 'internal' })).toEqual({ body: {}, status: undefined, visibility: 'internal' })
  })

  it('412: çakışma iletisi; 409 spec_unsigned: Türkçe kural iletisi', async () => {
    server.use(
      http.get(`${B}/issues/${ID.i1}`, () => HttpResponse.json(issueFull(ID.i1), { headers: { ETag: `W/"${ID.i1}:2"` } })),
      http.patch(`${B}/issues/${ID.i1}`, () => problemResponse(412, 'precondition_failed')),
      http.post(`${B}/issues/${ID.i1}\\:move`, () => problemResponse(409, 'rule_violation', { subcode: 'spec_unsigned' })),
    )
    const repo = make()
    expect(await repo.issues.update(ID.i1, { title: 'x' })).toMatchObject({ ok: false, status: 412, reason: expect.stringContaining('güncel hali yüklendi') })
    expect(await repo.issues.update(ID.i1, { status: 'doing' })).toMatchObject({ ok: false, status: 409, reason: 'Spec henüz imzalanmamış.' })
  })

  it('403: "İşlem reddedildi"; ilişki ekleme/silme ve yorum', async () => {
    server.use(
      http.post(`${B}/issues/${ID.i1}/relations`, () => problemResponse(403, 'scope_missing')),
      http.delete(`${B}/issues/${ID.i1}/relations/${ID.i2}`, () => new HttpResponse(null, { status: 204 })),
      http.post(`${B}/issues/${ID.i1}/comments`, async ({ request }) => HttpResponse.json({ id: uid(70), author: 'ceo', text: ((await request.json()) as { text: string }).text, at: AT }, { status: 201 })),
    )
    const repo = make()
    expect(await repo.issues.addRelation(ID.i1, 'blocks', ID.i2)).toMatchObject({ ok: false, status: 403 })
    expect((await repo.issues.removeRelation(ID.i1, ID.i2)).ok).toBe(true)
    expect((await repo.issues.addComment(ID.i1, 'merhaba')).ok).toBe(true)
  })

  it('meta: tek çağrıda (`/projects/meta`) tüm projelerin durum, etiket, cycle ve modülleri', async () => {
    let calls = 0
    const st = (p: string) => ({ id: `${p}-todo`, projectId: p, slug: 'todo', name: 'Yapılacak', group: 'unstarted', color: '#fff', order: 1 })
    server.use(http.get(`${B}/projects/meta`, () => (calls++, HttpResponse.json({ states: [st(P1), st(P2)], labels: [], cycles: [], modules: [] }))))
    const r = await make().issues.meta()
    expect(calls).toBe(1)
    expect(r.ok && r.data.states.map((s) => s.projectId)).toEqual([P1, P2])
  })

  it('toplu: ifVersions ETag önbelleğinden, durum yaması :move ile', async () => {
    let bulk: unknown
    server.use(
      http.get(`${B}/issues/${ID.i1}`, () => HttpResponse.json(issueFull(ID.i1, { rowVersion: 5 }), { headers: { ETag: `W/"${ID.i1}:5"` } })),
      http.post(`${B}/issues\\:bulk`, async ({ request }) => ((bulk = await request.json()), HttpResponse.json({ changed: 1, results: [{ id: ID.i1, ok: true }] }))),
    )
    const r = await make().issues.bulk([ID.i1], { priority: 'low' })
    expect(r).toEqual({ ok: true, data: 1 })
    expect(bulk).toEqual({ ids: [ID.i1], patch: { priority: 'low' }, ifVersions: { [ID.i1]: 5 } })
  })
})

describe('HttpRepo sorular ve kararlar', () => {
  it('liste: converted -> decided (QUESTION_STATUS_FROM_API), withdrawn listede kalır', async () => {
    server.use(http.get(`${B}/questions`, () => HttpResponse.json(page([question(ID.q1, { status: 'converted' }), question(uid(12), { status: 'withdrawn' }), question(uid(13))]))))
    const r = await make().questions.list()
    expect(r.ok && r.data.map((q) => q.status)).toEqual(['decided', 'withdrawn', 'open'])
    expect(QUESTION_STATUS_FROM_API).toEqual({ open: 'open', clarification_requested: 'clarification_requested', answered: 'answered', withdrawn: 'withdrawn', converted: 'decided' })
  })

  it('answer: şık cevabı If-Match ile; "hiçbiri" custom metne eşlenir', async () => {
    const bodies: unknown[] = []
    server.use(
      http.get(`${B}/questions/${ID.q1}`, () => HttpResponse.json(question(ID.q1), { headers: { ETag: `W/"${ID.q1}:2"` } })),
      http.post(`${B}/questions/${ID.q1}/answer`, async ({ request }) => {
        bodies.push({ ifm: request.headers.get('if-match'), body: await request.json() })
        return HttpResponse.json(question(ID.q1, { status: 'answered', answer: { optionId: 'o1', comment: '', by: 'ceo', at: AT } }))
      }),
    )
    const repo = make()
    expect((await repo.questions.answer(ID.q1, { optionId: 'o1', comment: 'ok' })).ok).toBe(true)
    await repo.questions.answer(ID.q1, { optionId: null, custom: 'Şöyle olsun' })
    expect(bodies[0]).toEqual({ ifm: `W/"${ID.q1}:2"`, body: { optionId: 'o1', comment: 'ok' } })
    expect((bodies[1] as { body: unknown }).body).toEqual({ custom: 'Şöyle olsun' })
  })

  it('clarify: :clarify If-Match ile { text } gönderir; clarification_requested durumu ve iç yorum ön yüze geçer', async () => {
    const seen: unknown[] = []
    server.use(
      http.get(`${B}/questions/${ID.q1}`, () => HttpResponse.json(question(ID.q1), { headers: { ETag: `W/"${ID.q1}:2"` } })),
      http.post(`${B}/questions/${ID.q1}\\:clarify`, async ({ request }) => {
        seen.push({ ifm: request.headers.get('if-match'), body: await request.json() })
        return HttpResponse.json(question(ID.q1, { status: 'clarification_requested', comments: [{ id: uid(40), author: 'ceo', text: 'Hangi sürüm?', at: AT, visibility: 'internal' }] }))
      }),
    )
    const r = await make().questions.clarify(ID.q1, 'Hangi sürüm?')
    expect(r.ok && r.data.status).toBe('clarification_requested')
    expect(r.ok && r.data.comments[0]).toMatchObject({ author: 'ceo', visibility: 'internal' })
    expect(seen).toEqual([{ ifm: `W/"${ID.q1}:2"`, body: { text: 'Hangi sürüm?' } }])
  })

  it('WP-12 answerTyped: :answer-typed If-Match ile tipli değer; saveDraft: PUT /draft (If-Match yok); tür ve cevap değeri ön yüze geçer', async () => {
    const seen: unknown[] = []
    const typed = { kind: 'ranking', optionIds: ['o2', 'o1'] }
    server.use(
      http.get(`${B}/questions/${ID.q1}`, () => HttpResponse.json(question(ID.q1), { headers: { ETag: `W/"${ID.q1}:2"` } })),
      http.post(`${B}/questions/${ID.q1}\\:answer-typed`, async ({ request }) => {
        seen.push({ ifm: request.headers.get('if-match'), body: await request.json() })
        return HttpResponse.json(question(ID.q1, { status: 'answered', kind: 'ranking', answer: { optionId: null, custom: '1. B > 2. A', comment: '', by: 'ceo', at: AT, value: typed } }))
      }),
      http.put(`${B}/questions/${ID.q1}/draft`, async ({ request }) => {
        seen.push({ put: await request.json() })
        return HttpResponse.json(question(ID.q1, { kind: 'ranking', draft: { value: typed, comment: 'x', at: AT } }))
      }),
    )
    const repo = make()
    const a = await repo.questions.answerTyped(ID.q1, { value: { kind: 'ranking', optionIds: ['o2', 'o1'] }, comment: 'sıra bu' })
    expect(a.ok ? a.data.kind : JSON.stringify(a)).toBe('ranking')
    expect(a.ok && a.data.answer?.value).toEqual(typed)
    const d = await repo.questions.saveDraft(ID.q1, { value: { kind: 'ranking', optionIds: ['o2', 'o1'] }, comment: 'x' })
    expect(d.ok && d.data.draft?.comment).toBe('x')
    expect(seen).toEqual([{ ifm: `W/"${ID.q1}:2"`, body: { value: typed, comment: 'sıra bu' } }, { put: { value: typed, comment: 'x' } }])
  })

  it('karar kabulü (ADR-0008): oturum yeter, passkey/sign-options YOK; Idempotency-Key yok, If-Match var', async () => {
    const seen: { body?: unknown } = {}
    let hdr: Headers | undefined
    let accept: unknown
    server.use(
      signOptions(seen),
      http.get(`${B}/decisions/${ID.d1}`, () => HttpResponse.json(decision(ID.d1), { headers: { ETag: `W/"${ID.d1}:2"` } })),
      http.post(`${B}/decisions/${ID.d1}\\:accept`, async ({ request }) => {
        hdr = request.headers
        accept = await request.json()
        return HttpResponse.json(decision(ID.d1, { status: 'accepted', chosenOptionId: 'o1' }))
      }),
    )
    const r = await make().decisions.accept(ID.d1, 'o1')
    expect(r.ok && r.data.status).toBe('accepted')
    expect(seen.body).toBeUndefined()
    expect(webauthnGet).not.toHaveBeenCalled()
    expect(accept).toEqual({ optionId: 'o1' })
    expect(hdr?.has('idempotency-key')).toBe(false)
    expect(hdr?.get('if-match')).toBe(`W/"${ID.d1}:2"`)
  })

  it('karar kabulü: sunucu 403 webauthn_required derse (politika) isteğe bağlı passkey akışına geçilir: /sign/options (accept) -> :accept nonce+assertion', async () => {
    const seen: { body?: unknown } = {}
    let hdr: Headers | undefined
    let accept: unknown
    server.use(
      signOptions(seen),
      http.get(`${B}/decisions/${ID.d1}`, () => HttpResponse.json(decision(ID.d1), { headers: { ETag: `W/"${ID.d1}:2"` } })),
      http.post(`${B}/decisions/${ID.d1}\\:accept`, async ({ request }) => {
        hdr = request.headers
        const b = (await request.json()) as { assertion?: unknown }
        if (b.assertion === undefined) return problemResponse(403, 'webauthn_required')
        accept = b
        return HttpResponse.json(decision(ID.d1, { status: 'accepted', chosenOptionId: 'o1' }))
      }),
    )
    const r = await make().decisions.accept(ID.d1, 'o1')
    expect(r.ok && r.data.status).toBe('accepted')
    expect(seen.body).toEqual({ subjectType: 'decision', subjectId: ID.d1, bind: { action: 'accept', optionId: 'o1' } })
    expect(webauthnGet).toHaveBeenCalledWith(expect.objectContaining({ challenge: 'Y2hhbGxlbmdl', userVerification: 'required' }))
    expect(accept).toMatchObject({ optionId: 'o1', nonce: NONCE, assertion: assertionJson })
    expect(hdr?.has('idempotency-key')).toBe(false)
    expect(hdr?.get('if-match')).toBe(`W/"${ID.d1}:2"`)
  })

  it('422 assertion_invalid ve 403 webauthn_required: yönlendirme yok, kodlar korunur', async () => {
    const onUnauth = vi.fn()
    server.use(
      signOptions(),
      http.get(`${B}/decisions/${ID.d1}`, () => HttpResponse.json(decision(ID.d1), { headers: { ETag: `W/"${ID.d1}:2"` } })),
      http.post(`${B}/decisions/${ID.d1}\\:accept`, () => problemResponse(422, 'assertion_invalid')),
    )
    const repo = make(onUnauth)
    expect(await repo.decisions.accept(ID.d1, 'o1')).toMatchObject({ ok: false, code: 'assertion_invalid', status: 422 })
    server.use(http.post(`${B}/decisions/${ID.d1}\\:accept`, () => problemResponse(403, 'webauthn_required')))
    expect(await repo.decisions.accept(ID.d1, 'o1')).toMatchObject({ ok: false, code: 'webauthn_required', status: 403 })
    expect(onUnauth).not.toHaveBeenCalled()
  })

  it('passkey penceresi kapatılırsa webauthn_cancelled döner, sunucuya istek gitmez', async () => {
    vi.mocked(webauthnGet).mockRejectedValueOnce(new Error('NotAllowedError'))
    server.use(signOptions(), http.get(`${B}/decisions/${ID.d1}`, () => HttpResponse.json(decision(ID.d1), { headers: { ETag: `W/"${ID.d1}:2"` } })), http.post(`${B}/decisions/${ID.d1}\\:accept`, () => problemResponse(403, 'webauthn_required')))
    expect(await make().decisions.accept(ID.d1, 'o1')).toMatchObject({ ok: false, code: 'webauthn_cancelled' })
  })

  it('yerini al: eski kararın seçenekleri bağlanan alanlara girer; sorudan karar ve spec taslağı', async () => {
    const seen: { body?: unknown } = {}
    let sup: unknown
    server.use(
      signOptions(seen),
      http.get(`${B}/decisions/${ID.d1}`, () => HttpResponse.json(decision(ID.d1, { status: 'accepted' }), { headers: { ETag: `W/"${ID.d1}:2"` } })),
      http.post(`${B}/decisions/${ID.d1}\\:supersede`, async ({ request }) => ((sup = await request.json()), HttpResponse.json(decision(uid(22), { key: 'ADR-2' }), { status: 201 }))),
      http.get(`${B}/questions/${ID.q1}`, () => HttpResponse.json(question(ID.q1), { headers: { ETag: `W/"${ID.q1}:2"` } })),
      http.post(`${B}/questions/${ID.q1}\\:to-decision`, () => HttpResponse.json(decision(uid(23)), { status: 201 })),
      http.post(`${B}/decisions/${ID.d1}\\:create-spec`, () => HttpResponse.json(specRec(ID.s1), { status: 201 })),
    )
    const repo = make()
    const r = await repo.decisions.supersede(ID.d1, { title: 'Yeni', reason: 'Neden' })
    expect(r.ok && r.data.key).toBe('ADR-2')
    expect(seen.body).toBeUndefined() // oturum yeter
    expect(sup).toEqual({ title: 'Yeni', context: 'Neden', options: [{ label: 'A', summary: 'Özet A' }] })
    expect((await repo.questions.toDecision(ID.q1)).ok).toBe(true)
    const s = await repo.decisions.createSpec(ID.d1)
    expect(s.ok && s.data.id).toBe(ID.s1)
  })
})

describe('HttpRepo spec ve onay', () => {
  const sig = { by: 'ceo', at: AT, versionN: 2, method: 'passkey', bodyHash: HASH, body: 'eski', signatureValid: true, credentialRevoked: false }

  it('get: sözleşme -> domain (sürüm etiketi, imza görünümü, düşen imza geçmişi, signatureValid)', async () => {
    server.use(
      http.get(`${B}/specs/${ID.s1}`, () =>
        HttpResponse.json(specRec(ID.s1, { status: 'signed', signature: { ...sig, versionN: 3, signatureValid: false }, signatureHistory: [{ ...sig, revokedAt: AT, reason: 'Revize' }], gateTokens: { appsec: uid(90) }, gateAgents: { appsec: 'appsec' }, gateIndependence: 'same_os_user', sharedTokenGates: [], authorTokenId: uid(91), author: 'business-analyst' })),
      ),
    )
    const r = await make().specs.get(ID.s1)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data).toMatchObject({ version: '1.2', versionN: 3, bodyHash: HASH, signatureValid: false })
    expect(r.data.signature?.version).toBe('1.2')
    expect(r.data.signatureHistory[0]).toMatchObject({ version: '1.1', body: 'eski', reason: 'Revize' })
    expect(r.data.versions.map((v) => v.n)).toEqual([3, 2])
    expect(r.data.gateTokens).toEqual({ appsec: uid(90) })
    expect(r.data).toMatchObject({ gateAgents: { appsec: 'appsec' }, gateIndependence: 'same_os_user', sharedTokenGates: [] })
  })

  it('imza (ADR-0008): taze okuma -> /sign {versionN, bodyHash} oturumla, If-Match; passkey ve sign-options yok', async () => {
    const seen: { body?: unknown } = {}
    let signBody: unknown
    let hdr: Headers | undefined
    server.use(
      http.get(`${B}/specs/${ID.s1}`, () => HttpResponse.json(specRec(ID.s1), { headers: { ETag: `W/"${ID.s1}:7"` } })),
      signOptions(seen),
      http.post(`${B}/specs/${ID.s1}/sign`, async ({ request }) => {
        hdr = request.headers
        signBody = await request.json()
        return HttpResponse.json({ signature: { ...sig, versionN: 3 }, unblocked: [ID.i1, ID.i2] })
      }),
    )
    const r = await make().specs.sign(ID.s1, { versionN: 3, body: '## Amaç\n\nMetin' })
    expect(r).toEqual({ ok: true, data: { unblocked: [ID.i1, ID.i2] } })
    expect(seen.body).toBeUndefined()
    expect(webauthnGet).not.toHaveBeenCalled()
    expect(signBody).toEqual({ versionN: 3, bodyHash: HASH })
    expect(hdr?.get('if-match')).toBe(`W/"${ID.s1}:7"`)
    expect(hdr?.has('idempotency-key')).toBe(false)
  })

  it('imza: politika spec_sign=webauthn (403 webauthn_required) -> /sign/options (spec,versionN) -> passkey -> /sign nonce+assertion', async () => {
    const seen: { body?: unknown } = {}
    const bodies: Array<Record<string, unknown>> = []
    server.use(
      http.get(`${B}/specs/${ID.s1}`, () => HttpResponse.json(specRec(ID.s1), { headers: { ETag: `W/"${ID.s1}:7"` } })),
      signOptions(seen),
      http.post(`${B}/specs/${ID.s1}/sign`, async ({ request }) => {
        const b = (await request.json()) as Record<string, unknown>
        bodies.push(b)
        return b.assertion === undefined ? problemResponse(403, 'webauthn_required') : HttpResponse.json({ signature: { ...sig, versionN: 3 }, unblocked: [] })
      }),
    )
    const r = await make().specs.sign(ID.s1, { versionN: 3, body: '## Amaç\n\nMetin' })
    expect(r.ok).toBe(true)
    expect(seen.body).toEqual({ subjectType: 'spec', subjectId: ID.s1, versionN: 3 })
    expect(bodies[1]).toEqual({ versionN: 3, bodyHash: HASH, nonce: NONCE, assertion: assertionJson })
  })

  it('imza: ekrandaki metin güncelden farklıysa stale_spec, passkey istenmez', async () => {
    server.use(http.get(`${B}/specs/${ID.s1}`, () => HttpResponse.json(specRec(ID.s1, { body: 'değişmiş' }), { headers: { ETag: `W/"${ID.s1}:8"` } })))
    const r = await make().specs.sign(ID.s1, { versionN: 3, body: '## Amaç\n\nMetin' })
    expect(r).toMatchObject({ ok: false, code: 'stale_spec', status: 412 })
    expect(webauthnGet).not.toHaveBeenCalled()
  })

  it('imza 409 gates_pending / 412 ve değişiklik iste, ret, sürüm gövdesi', async () => {
    server.use(
      http.get(`${B}/specs/${ID.s1}`, () => HttpResponse.json(specRec(ID.s1), { headers: { ETag: `W/"${ID.s1}:7"` } })),
      signOptions(),
      http.post(`${B}/specs/${ID.s1}/sign`, () => problemResponse(409, 'rule_violation', { subcode: 'gates_pending' })),
      http.post(`${B}/specs/${ID.s1}\\:request-change`, async ({ request }) => HttpResponse.json(specRec(ID.s1, { status: 'changes_requested' }), { headers: { 'x-body': JSON.stringify(await request.json()) } })),
      http.post(`${B}/specs/${ID.s1}\\:reject`, async ({ request }) => ((await request.json()) as { confirm: boolean }).confirm ? HttpResponse.json(specRec(ID.s1, { status: 'rejected' })) : problemResponse(422, 'validation_failed')),
      http.get(`${B}/specs/${ID.s1}/versions/2`, () => HttpResponse.json({ n: 2, label: '1.1', body: 'eski metin', bodyHash: HASH, summary: 's', author: 'ceo', createdAt: AT })),
    )
    const repo = make()
    expect(await repo.specs.sign(ID.s1, { versionN: 3, body: '## Amaç\n\nMetin' })).toMatchObject({ ok: false, reason: 'Kapılar bitmeden imzalanamaz.' })
    expect((await repo.specs.requestChange(ID.s1, 'eksik')).ok).toBe(true)
    const rej = await repo.specs.reject(ID.s1, 'kalıcı')
    expect(rej.ok && rej.data.status).toBe('rejected')
    expect(await repo.specs.versionBody(ID.s1, 2)).toEqual({ ok: true, data: 'eski metin' })
  })

  it('onay (ADR-0008): imza reddi ve zarf onayı oturumla; politika webauthn ise passkey önce; imza onayı spec imzasıdır', async () => {
    const bodies: Array<Record<string, unknown>> = []
    const binds: unknown[] = []
    server.use(
      http.get(`${B}/approvals/${ID.a1}`, () => HttpResponse.json(approvalRec(ID.a1, { type: 'push' }), { headers: { ETag: `W/"${ID.a1}:2"` } })),
      http.get(`${B}/approvals/${uid(43)}`, () => HttpResponse.json(approvalRec(uid(43), { type: 'push', authMode: 'webauthn' }), { headers: { ETag: `W/"${uid(43)}:2"` } })),
      http.get(`${B}/approvals/${uid(42)}`, () => HttpResponse.json(approvalRec(uid(42), { type: 'imza', specId: ID.s1 }), { headers: { ETag: `W/"${uid(42)}:2"` } })),
      http.get(`${B}/specs/${ID.s1}`, () => HttpResponse.json(specRec(ID.s1), { headers: { ETag: `W/"${ID.s1}:7"` } })),
      http.post(`${B}/sign/options`, async ({ request }) => {
        binds.push(await request.json())
        return HttpResponse.json({ nonce: NONCE, challenge: 'Y2g', allowCredentials: [], timeout: 120000 })
      }),
      http.post(`${B}/approvals/:id/decide`, async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>)
        return HttpResponse.json(approvalRec(ID.a1, { status: 'approved' }))
      }),
    )
    const repo = make()
    expect((await repo.approvals.decide(uid(42), 'rejected', 'eksik')).ok).toBe(true)
    expect(bodies[0]).toEqual({ decision: 'rejected', note: 'eksik' })
    expect((await repo.approvals.decide(ID.a1, 'approved')).ok).toBe(true)
    expect(bodies[1]).toEqual({ decision: 'approved' })
    expect(binds).toHaveLength(0)
    expect((await repo.approvals.decide(uid(42), 'approved', undefined, { versionN: 3, body: '## Amaç\n\nMetin' })).ok).toBe(true)
    expect(bodies[2]).toEqual({ decision: 'approved', versionN: 3, bodyHash: HASH })
    expect((await repo.approvals.decide(uid(43), 'approved')).ok).toBe(true)
    expect(bodies[3]).toMatchObject({ decision: 'approved', nonce: NONCE, assertion: assertionJson })
    expect(binds[0]).toEqual({ subjectType: 'approval', subjectId: uid(43), bind: { decision: 'approved' } })
  })
})

describe('HttpRepo beklenenler, bildirimler, denetim, sayaçlar, müşteri görünümü', () => {
  it('beklenen kapatma; bildirim okundu ve tümü; sayaçlar', async () => {
    let mark: unknown[] = []
    const counterUrls: string[] = []
    server.use(
      http.get(`${B}/expectations/${ID.e1}`, () => HttpResponse.json(expectationRec(ID.e1), { headers: { ETag: `W/"${ID.e1}:2"` } })),
      http.post(`${B}/expectations/${ID.e1}\\:complete`, () => HttpResponse.json(expectationRec(ID.e1, { status: 'done', doneAt: AT }))),
      http.get(`${B}/notifications`, () => HttpResponse.json(page([notificationRec(ID.n1)]))),
      http.post(`${B}/notifications\\:mark-read`, async ({ request }) => ((mark = [...mark, await request.json()]), HttpResponse.json({ count: 1 }))),
      http.get(`${B}/counters`, ({ request }) => ((counterUrls.push(new URL(request.url).search), HttpResponse.json({ questions: 2, approvals: 1, expectations: 3, notifications: 4 })))),
    )
    const repo = make()
    expect((await repo.expectations.complete(ID.e1, 'yaptım')).ok).toBe(true)
    expect((await repo.notifications.list()).ok).toBe(true)
    await repo.notifications.markRead(ID.n1)
    await repo.notifications.markAllRead()
    expect(mark).toEqual([{ ids: [ID.n1] }, { all: true }])
    expect(await repo.counters.get()).toEqual({ ok: true, data: { questions: 2, approvals: 1, expectations: 3, notifications: 4 } })
    await repo.counters.get([P1, 'IA'])
    await repo.counters.get([])
    expect(counterUrls).toEqual(['', `?project=${P1},IA`, ''])
  })

  it('denetim: sonuç ok/denied -> başarılı/reddedildi; süzgeç sorguda; zincir doğrulama', async () => {
    let auditUrl = ''
    server.use(
      http.get(`${B}/audit`, ({ request }) => { auditUrl = request.url; return HttpResponse.json(page([{ seq: 7, at: AT, actor: 'ceo', action: 'signSpec', recordType: 'spec', recordId: ID.s1, summary: 'imzalandı', result: 'ok', reason: null, queuedAt: '2026-12-01T08:00:00.000Z' }, { seq: 8, at: AT, actor: 'appsec', action: 'passGate', recordType: 'spec', recordId: ID.s1, summary: 'kapı', result: 'denied', reason: 'self_review' }])) }),
      http.get(`${B}/audit/verify`, () => HttpResponse.json({ ok: false, checked: 8, brokenAtSeq: 5, lastAnchor: null, acceptedLosses: [] })),
    )
    const repo = make()
    const r = await repo.audit.page({ action: 'signSpec,passGate', sort: 'at:asc' }, '2', 50)
    expect(r.ok && r.data.items.map((e) => e.result)).toEqual(['başarılı', 'reddedildi'])
    expect(r.ok && r.data.items[1]!.summary).toContain('self_review')
    expect(r.ok && r.data.total).toBe(2)
    expect(r.ok && r.data.items.map((e) => e.queuedAt)).toEqual(['2026-12-01T08:00:00.000Z', undefined])
    expect(r.ok && 'queuedAt' in r.data.items[1]!).toBe(false)
    expect(auditUrl).toContain('action=signSpec%2CpassGate')
    expect(auditUrl).toContain('sort=at%3Aasc')
    expect(auditUrl).toContain('cursor=2')
    expect(auditUrl).toContain('limit=50')
    expect(await repo.audit.verify()).toEqual({ ok: true, data: { ok: false, checked: 8, brokenAtSeq: 5, acceptedLosses: [] } })
  })

  it('müşteri görünümü anahtarı PUT /me/customer-view; sunucu 403 customer_view_readonly yazma iletisi', async () => {
    server.use(
      http.put(`${B}/me/customer-view`, async ({ request }) => HttpResponse.json({ on: ((await request.json()) as { on: boolean }).on })),
      http.post(`${B}/notifications\\:mark-read`, () => problemResponse(403, 'customer_view_readonly')),
    )
    const repo = make()
    expect(await repo.auth.setCustomerView(true)).toEqual({ ok: true, data: true })
    expect(await repo.notifications.markRead(ID.n1)).toMatchObject({ ok: false, status: 403, reason: 'Müşteri görünümünde yazma yapılamaz.' })
  })

  it('401 yalnız veri çağrısında girişe yönlendirir', async () => {
    const onUnauth = vi.fn()
    server.use(http.get(`${B}/questions`, () => problemResponse(401, 'unauthenticated')))
    await make(onUnauth).questions.list()
    expect(onUnauth).toHaveBeenCalledTimes(1)
  })
})

describe('HttpRepo ajanlar ve token', () => {
  const tok = { id: uid(80), prefix: 'tt_agent_01J9Z3', scopes: ['read'], projects: '*', expiresAt: '2026-12-01T00:00:00.000Z', lastUsedAt: null, revokedAt: null, pausedAt: null }

  it('liste; token oluşturma (ADR-0008): oturumla, düz token yalnız dönüşte, Idempotency-Key yok', async () => {
    const seen: { body?: unknown } = {}
    let hdr: Headers | undefined
    let created: unknown
    server.use(
      http.get(`${B}/agents`, () => HttpResponse.json([{ id: 'backend-engineer', displayName: 'Backend', pausedAt: null, tokens: [tok] }])),
      signOptions(seen),
      http.post(`${B}/agents/backend-engineer/tokens`, async ({ request }) => {
        hdr = request.headers
        created = await request.json()
        return HttpResponse.json({ tokenId: uid(81), token: `tt_agent_${uid(81)}_${'A'.repeat(43)}` }, { status: 201 })
      }),
    )
    const repo = make()
    const l = await repo.agents.list()
    expect(l.ok && l.data[0]!.tokens[0]!.prefix).toBe('tt_agent_01J9Z3')
    const r = await repo.agents.createToken('backend-engineer', { scopes: ['read', 'write:issues'], projects: [P1], ttlDays: 14 })
    expect(r.ok && r.data.token.startsWith('tt_agent_')).toBe(true)
    expect(seen.body).toBeUndefined()
    expect(created).toEqual({ scopes: ['read', 'write:issues'], projects: [P1], ttlDays: 14 })
    expect(hdr?.has('idempotency-key')).toBe(false)
  })

  it('iptal gerekçeyle; duraklat gerekçeyle; devam; ajan oluşturma', async () => {
    let reason: unknown
    let paused: unknown
    server.use(
      http.delete(`${B}/agents/backend-engineer/tokens/${tok.id}`, async ({ request }) => ((reason = await request.json()), new HttpResponse(null, { status: 204 }))),
      http.post(`${B}/agents/backend-engineer/tokens/${tok.id}\\:pause`, async ({ request }) => ((paused = await request.json()), new HttpResponse(null, { status: 204 }))),
      http.post(`${B}/agents/backend-engineer/tokens/${tok.id}\\:resume`, () => new HttpResponse(null, { status: 204 })),
      http.post(`${B}/agents`, () => HttpResponse.json({ id: 'qa-agent', displayName: 'QA', pausedAt: null, tokens: [] }, { status: 201 })),
    )
    const repo = make()
    expect((await repo.agents.revokeToken('backend-engineer', tok.id, 'sızdı')).ok).toBe(true)
    expect(reason).toEqual({ reason: 'sızdı' })
    expect((await repo.agents.pauseToken('backend-engineer', tok.id, 'şüpheli')).ok).toBe(true)
    expect(paused).toEqual({ reason: 'şüpheli' })
    expect((await repo.agents.resumeToken('backend-engineer', tok.id)).ok).toBe(true)
    expect((await repo.agents.create('qa-agent', 'QA')).ok).toBe(true)
  })
})

describe('spec-0041 AC-15: ajan günlük sınırları', () => {
  const usage = [{ day: '2026-12-30', requests: 340, writes: 25 }]
  const view = { id: 'claude-code', displayName: 'Claude', pausedAt: null, tokens: [], dailyRequestLimit: null, dailyWriteLimit: 2000, usage }

  it('liste sınır ve kullanımı taşır; güncelleme PATCH ile gider, null sınırı kaldırır', async () => {
    let sent: unknown
    server.use(
      http.get(`${B}/agents`, () => HttpResponse.json([view])),
      http.patch(`${B}/agents/claude-code`, async ({ request }) => ((sent = await request.json()), HttpResponse.json(view))),
    )
    const repo = make()
    const l = await repo.agents.list()
    expect(l.ok && l.data[0]).toMatchObject({ dailyRequestLimit: null, dailyWriteLimit: 2000, usage })
    const r = await repo.agents.update('claude-code', { dailyRequestLimit: null, dailyWriteLimit: 2000 })
    expect(r.ok && r.data.dailyWriteLimit).toBe(2000)
    expect(sent).toEqual({ dailyRequestLimit: null, dailyWriteLimit: 2000 })
  })

  it('mock: ajanlar sınırsız başlar; sınır yazılır ve kaldırılır', async () => {
    const { agents } = createMockRepo()
    const first = await agents.list()
    if (!first.ok) throw new Error(first.reason)
    const id = first.data[0]!.id
    expect(first.data[0]).toMatchObject({ dailyRequestLimit: null, dailyWriteLimit: null, usage: [] })
    const read = async () => {
      const r = await agents.list()
      return r.ok ? r.data.find((a) => a.id === id) : undefined
    }
    await agents.update(id, { dailyRequestLimit: 10, dailyWriteLimit: 5 })
    await agents.update(id, { dailyWriteLimit: null })
    expect(await read()).toMatchObject({ dailyRequestLimit: 10, dailyWriteLimit: null })
  })
})

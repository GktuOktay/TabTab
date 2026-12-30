import { afterEach, describe, expect, it } from 'vitest'
import { problem } from '../work/env.js'
import { body, etagOf, idemKey, recEnv, type Json, type RecEnv } from '../records/env.js'

// T-22 K-1 (yetki matrisi: kapsam ve proje listesi eylem başına), KA-17 (kapsam ve K-8), KA-35 (KR-1 uyarısı).

let w: RecEnv
afterEach(async () => w?.close())

const BODY = '## Amaç\n\nÖrnek.\n\n## Kabul\n\n1. KA-1'
const GHOST = '01J9Z3K8M6Q4W2T7V5X1B0C8DE'

describe('T-22 K-1: kapsam matrisi (her yazma eylemi kendi kapsamını ister)', () => {
  it('yalnız `read` token\'ı: her yazma uçu 403 scope_missing + denied (aktör ajan, token_id dolu); okuma çalışır', async () => {
    w = await recEnv()
    const p = await w.project('SC')
    const reader = await w.agent('reader', ['read'])
    const { spec } = await w.spec(p.id, 2)
    const issue = await w.issue(p.id)
    const key = () => ({ 'idempotency-key': idemKey() })
    const cases: Array<[string, 'POST' | 'PUT', string, Json, Record<string, string>]> = [
      ['POST /issues', 'POST', '/issues', { projectId: p.id, title: 'x' }, key()],
      ['POST /issues/{id}/comments', 'POST', `/issues/${issue.id}/comments`, { text: 'x' }, {}],
      ['POST /questions', 'POST', '/questions', { projectId: p.id, title: 'x' }, key()],
      ['POST /cycles', 'POST', '/cycles', { projectId: p.id, name: 'x', start: '2026-01-01', end: '2026-01-02' }, key()],
      ['POST /labels', 'POST', '/labels', { projectId: p.id, name: 'x', color: '#112233' }, key()],
      ['POST /expectations', 'POST', '/expectations', { projectId: p.id, title: 'x', description: 'y' }, key()],
      ['POST /approvals', 'POST', '/approvals', { projectId: p.id, type: 'push', action: 'x', impact: 'y', reversible: true, evidence: [] }, key()],
      ['PUT gate', 'PUT', `/specs/${spec.id}/versions/1/gates/spec-critic`, { status: 'passed' }, {}],
    ]
    for (const [name, method, path, b, headers] of cases) {
      const before = w.env.auditRows("result='denied'").length
      const r = await reader.req(method, path, { body: b, headers })
      expect([name, r.statusCode, problem(r).code]).toEqual([name, 403, 'scope_missing'])
      const denied = w.env.auditRows("result='denied'")
      expect(denied, name).toHaveLength(before + 1)
      expect(denied.at(-1)).toMatchObject({ actor_kind: 'agent', actor_id: 'reader', token_id: reader.tokenId })
    }
    expect((await reader.req('GET', `/issues/${issue.id}`)).statusCode).toBe(200)
    expect((await reader.req('GET', '/specs')).statusCode).toBe(200)
  })

  it('her yazma kapsamı yalnız kendi eylemini açar (çapraz kapsam yok): write:issues soru açamaz, write:questions iş açamaz', async () => {
    w = await recEnv()
    const p = await w.project('XS')
    const issuer = await w.agent('issuer', ['read', 'write:issues'])
    const asker = await w.agent('asker', ['read', 'write:questions'])
    const k = () => ({ 'idempotency-key': idemKey() })
    expect((await issuer.req('POST', '/questions', { body: { projectId: p.id, title: 'x' }, headers: k() })).statusCode).toBe(403)
    expect((await asker.req('POST', '/issues', { body: { projectId: p.id, title: 'x' }, headers: k() })).statusCode).toBe(403)
    expect((await issuer.req('POST', '/issues', { body: { projectId: p.id, title: 'x' }, headers: k() })).statusCode).toBe(201)
    expect((await asker.req('POST', '/questions', { body: { projectId: p.id, title: 'x' }, headers: k() })).statusCode).toBe(201)
    // yorum kapsamı ayrı: write:issues yorum yazamaz
    const iss = body(await issuer.req('GET', '/issues?limit=1')).items[0]
    expect((await issuer.req('POST', `/issues/${iss.id}/comments`, { body: { text: 'x' } })).statusCode).toBe(403)
  })

  it('proje listesi: token yalnız kendi projesinde okur/yazar; diğer projede liste dışı, detay ve yazma 404 (+ denied)', async () => {
    w = await recEnv()
    const a = await w.project('PA')
    const b = await w.project('PB')
    const ia = await w.issue(a.id)
    const ib = await w.issue(b.id)
    const { spec: specB } = await w.spec(b.id, 2)
    const ag = await w.agent('scoped', ['read', 'write:issues', 'write:questions', 'write:comments'], [a.id])
    const ids = (r: { json(): unknown }) => ((r.json() as { items: Json[] }).items).map((x) => x.id)
    expect(ids(await ag.req('GET', '/issues'))).toEqual([ia.id])
    expect((await ag.req('GET', `/issues/${ib.id}`)).statusCode).toBe(404)
    expect((await ag.req('GET', `/specs/${specB.id}`)).statusCode).toBe(404)
    expect(ids(await ag.req('GET', '/specs'))).toEqual([])
    expect((await ag.req('POST', '/issues', { body: { projectId: b.id, title: 'x' }, headers: { 'idempotency-key': idemKey() } })).statusCode).toBe(404)
    expect((await ag.req('POST', `/issues/${ib.id}/comments`, { body: { text: 'x' } })).statusCode).toBe(404)
    expect((await ag.req('POST', '/questions', { body: { projectId: b.id, title: 'x' }, headers: { 'idempotency-key': idemKey() } })).statusCode).toBe(404)
    expect((await ag.req('POST', '/issues', { body: { projectId: a.id, title: 'ok' }, headers: { 'idempotency-key': idemKey() } })).statusCode).toBe(201)
    expect(w.count('issue', 'project_id = ?', b.id)).toBe(1) // yalnız CEO'nun açtığı
  })
})

describe('T-22 K-1/K-29: token proje listesi kod ya da id içerebilir (bildirimler)', () => {
  it('kodla ("PC") tanımlı token kendi projesinin bildirimlerini görür, diğerini görmez; ULID ile aynı sonuç', async () => {
    w = await recEnv()
    const a = await w.project('PC')
    const b = await w.project('PD')
    await w.ceo('POST', '/questions', { body: { projectId: a.id, title: 'bir' } })
    await w.ceo('POST', '/questions', { body: { projectId: b.id, title: 'iki' } })
    const byCode = await w.agent('by-code', ['read'], ['PC'])
    const byId = await w.agent('by-id', ['read'], [a.id])
    for (const ag of [byCode, byId]) {
      const r = body<{ total: number; items: Json[] }>(await ag.req('GET', '/notifications'))
      expect(r.total).toBe(1)
      expect(r.items[0]).toMatchObject({ projectId: a.id })
    }
  })
})

describe('T-22 KA-17: kapı kapsamı ve K-8 (kendi işini doğrulama)', () => {
  async function lane2() {
    const p = await w.project('KG')
    const writer = await w.agent('writer', ['read', 'write:specs'])
    const d = await w.decision(p.id)
    const sp = await writer.req('POST', `/decisions/${d.id}:create-spec`, { body: { lane: 2, body: BODY }, headers: { 'idempotency-key': idemKey() } })
    expect(sp.statusCode, sp.body).toBe(201)
    const spec = body(sp)
    expect((await writer.req('POST', `/specs/${spec.id}:submit`, { headers: { 'if-match': etagOf(sp) } })).statusCode).toBe(200)
    return { p, writer, spec }
  }

  it('gate:appsec kapsamsız ajan appsec kapısını yazamaz (scope_missing, ad "appsec" olsa da); gate:spec-critic kapsamlı `spec-critic-2` geçer; yanlış kapı kapsamı 403', async () => {
    w = await recEnv()
    const { spec } = await lane2()
    const fake = await w.legacyAgent('appsec', ['read', 'gate:spec-critic']) // adı appsec, kapsamı spec-critic
    const r = await w.gate(fake, spec.id, 'appsec')
    expect([r.statusCode, problem(r).code]).toEqual([403, 'scope_missing'])
    const c2 = await w.legacyAgent('spec-critic-2', ['read', 'gate:spec-critic'])
    const ok = await w.gate(c2, spec.id, 'spec-critic')
    expect(ok.statusCode, ok.body).toBe(200)
    expect(w.env.auditRows("action='passGate' AND result='ok'").at(-1)).toMatchObject({ actor_id: 'spec-critic-2' })
    const none = await w.agent('plain', ['read', 'write:specs'])
    expect((await w.gate(none, spec.id, 'spec-critic')).statusCode).toBe(403)
  })

  it('spec yazarı ajan kendi spec\'ine kapı yazamaz (self_review, kapsamı olsa da); CEO yazdığı spec\'e de yazamaz; başka ajan yazar', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const both = await w.legacyAgent('author', ['read', 'write:specs', 'gate:spec-critic'])
    const d = await w.decision(p.id)
    const sp = body(await both.req('POST', `/decisions/${d.id}:create-spec`, { body: { lane: 2, body: BODY }, headers: { 'idempotency-key': idemKey() } }))
    await both.req('POST', `/specs/${sp.id}:submit`, { headers: { 'if-match': etagOf(await both.req('GET', `/specs/${sp.id}`)) } })
    const own = await w.gate(both, sp.id, 'spec-critic')
    expect([own.statusCode, problem(own).code]).toEqual([403, 'self_review'])
    expect(w.env.auditRows("result='denied' AND action='passGate'").at(-1)).toMatchObject({ actor_id: 'author', token_id: both.tokenId })
    const other = await w.legacyAgent('other', ['read', 'gate:spec-critic'])
    expect((await w.gate(other, sp.id, 'spec-critic')).statusCode).toBe(200)
    // CEO kendi spec'ine yazamaz (K-8)
    const { spec: ceoSpec } = await w.spec(p.id, 2)
    await w.submit(ceoSpec.id)
    const ceoGate = await w.ceo('PUT', `/specs/${ceoSpec.id}/versions/1/gates/spec-critic`, { body: { status: 'passed' } })
    expect([ceoGate.statusCode, problem(ceoGate).code]).toEqual([403, 'self_review'])
  })

  it('KA-35: aynı kullanıcıdan farklı token\'larla yazılmış spec ve kapı → gateIndependence=same_os_user ve tek `gateTokenWarning` satırı; aynı token yazarı yok (token ajana bağlı)', async () => {
    w = await recEnv()
    const { spec } = await lane2()
    const critic = await w.legacyAgent('critic', ['read', 'gate:spec-critic'])
    expect((await w.getSpec(spec.id)).spec.gateIndependence).toBe('independent')
    expect((await w.gate(critic, spec.id, 'spec-critic')).statusCode).toBe(200)
    expect((await w.getSpec(spec.id)).spec.gateIndependence).toBe('same_os_user')
    const warns = w.env.auditRows("action='gateTokenWarning'")
    expect(warns).toHaveLength(1)
    expect(JSON.parse(warns[0]!.payload_json)).toMatchObject({ gate: 'spec-critic', gateTokenId: critic.tokenId })
    // CEO yazdığı spec'te uyarı yok (author token yok)
    const p2 = await w.project('KB')
    const { spec: s2 } = await w.spec(p2.id, 2)
    await w.submit(s2.id)
    expect((await w.gate(critic, s2.id, 'spec-critic')).statusCode).toBe(200)
    expect((await w.getSpec(s2.id)).spec.gateIndependence).toBe('independent')
    expect(w.env.auditRows("action='gateTokenWarning'")).toHaveLength(1)
  })

  it('K-8 ince ayar: kapı bulgusu olmadan failed 422; olmayan spec 404; kapsam kapı başına (appsec kapsamı spec-critic kapısını açmaz)', async () => {
    w = await recEnv()
    const { spec } = await lane2()
    const sec = await w.legacyAgent('sec', ['read', 'gate:appsec'])
    expect((await w.gate(sec, spec.id, 'spec-critic')).statusCode).toBe(403)
    expect((await w.gate(sec, spec.id, 'appsec', 1, 'failed')).statusCode).toBe(422)
    expect((await w.gate(sec, GHOST, 'appsec')).statusCode).toBe(404)
  })
})

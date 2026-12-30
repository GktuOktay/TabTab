import { afterEach, describe, expect, it } from 'vitest'
import { body, idemKey, recEnv, type Agent, type Json, type RecEnv } from '../records/env.js'
import { problem } from '../work/env.js'

// spec-0040 REQ-7..10: eski kapı tokenı = kimliği agency-gate olmayan, gate:* kapsamlı token.
let w: RecEnv
afterEach(async () => w?.close())

const BODY = '## Amaç\n\nÖrnek.\n\n## Kabul\n\n1. KA-1'
const DAY = 86_400_000
const FINDING = [{ severity: 'low', text: 'bulgu' }]
const create = async (by: Agent | null, projectId: string) => {
  const d = await w.decision(projectId)
  const input = { body: { lane: 2, body: BODY }, headers: { 'idempotency-key': idemKey() } }
  const r = by ? await by.req('POST', `/decisions/${d.id}:create-spec`, input) : await w.ceo('POST', `/decisions/${d.id}:create-spec`, input)
  expect(r.statusCode, r.body).toBe(201)
  return body<Json>(r).id as string
}
const age = (tokenId: string, ms: number) => w.env.db.prepare('UPDATE agent_token SET created_at = ? WHERE id = ?').run(new Date(w.env.clock.now().getTime() - ms).toISOString(), tokenId)
const listed = async (id: string) => body<Array<{ id: string; tokens: Array<{ scopes: string[]; expiresAt: string }> }>>(await w.ceo('GET', '/agents')).find((a) => a.id === id)!.tokens[0]!
const auditPayload = () => JSON.parse(w.env.auditRows("action='passGate' AND result='ok'").at(-1)!.payload_json as string) as Json

async function setup() {
  w = await recEnv()
  const p = await w.project()
  const spec = await create(null, p.id)
  await w.submit(spec)
  return { p, spec }
}

describe('AC-7 eski kapı tokenı', () => {
  it('kapı sonucu yazar, denetim legacyGateToken taşır; liste kapsamı ve bitişi döner; bitince 401', async () => {
    const { spec } = await setup()
    const old = await w.legacyAgent('old-critic', ['read', 'gate:spec-critic'])
    expect((await w.gate(old, spec, 'spec-critic')).statusCode).toBe(200)
    expect(auditPayload().legacyGateToken).toBe(true)
    const t = await listed('old-critic')
    expect(t.scopes).toEqual(['read', 'gate:spec-critic'])
    w.env.db.prepare('UPDATE agent_token SET expires_at = ? WHERE id = ?').run(w.env.clock.now().toISOString(), old.tokenId)
    expect((await old.req('GET', `/specs/${spec}`)).statusCode).toBe(401)
  })

  it('agency-gate sonucunda legacyGateToken yoktur', async () => {
    const { spec } = await setup()
    const gate = await w.agent('agency-gate', ['read', 'gate:spec-critic'])
    expect((await w.gate(gate, spec, 'spec-critic')).statusCode).toBe(200)
    expect(auditPayload()).not.toHaveProperty('legacyGateToken')
  })
})

describe('AC-8 eski kapı tokenı kendi yazdığı spec\'in bulgusunu kapatmaz', () => {
  async function scenario() {
    const { p } = await setup()
    const old = await w.legacyAgent('old-writer', ['read', 'write:specs', 'gate:spec-critic'])
    const other = await w.agent('reviser', ['read', 'write:specs'])
    const gate = await w.agent('agency-gate', ['read', 'gate:spec-critic'])
    return { p, old, other, gate }
  }
  const revise = async (by: Agent | null, spec: string) => {
    const { etag } = await w.getSpec(spec)
    const input = { body: { body: `${BODY}\n2. KA-2`, note: 'ek' }, headers: { 'if-match': etag } }
    const r = by ? await by.req('POST', `/specs/${spec}/versions`, input) : await w.ceo('POST', `/specs/${spec}/versions`, input)
    expect(r.statusCode, r.body).toBe(201)
  }
  const fail = async (gate: Agent, spec: string, n: number) => {
    const { etag, spec: s } = await w.getSpec(spec)
    if (s.status === 'draft') await w.ceoMatch('POST', `/specs/${spec}:submit`, etag)
    const r = await w.gate(gate, spec, 'spec-critic', n, 'failed', FINDING)
    expect(r.statusCode, r.body).toBe(200)
    return (await w.getSpec(spec)).spec.findings.find((f: Json) => f.versionN === n).id as string
  }
  const close = (by: Agent, spec: string, id: string) => by.req('POST', `/specs/${spec}/findings/${id}:close`, { body: { note: 'kapat' } })
  const refused = async (by: Agent, spec: string, id: string) => {
    const r = await close(by, spec, id)
    expect([r.statusCode, problem(r).code], r.body).toEqual([403, 'self_review'])
    expect((await w.getSpec(spec)).spec.findings.find((f: Json) => f.id === id).open).toBe(true)
  }

  it('spec\'i kendisi açtı, başkası revize etti', async () => {
    const { p, old, other, gate } = await scenario()
    const spec = await create(old, p.id)
    await revise(other, spec)
    await refused(old, spec, await fail(gate, spec, 2))
  })

  // Sürüm satırı değişmezdir; senaryo kurmak için tetikleyicisi kaldırılır.
  const setVersionToken = (spec: string, tokenId: string | null) => {
    for (const t of w.env.db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name='spec_version'").all() as Array<{ name: string }>) w.env.db.exec(`DROP TRIGGER ${t.name}`)
    w.env.db.prepare('UPDATE spec_version SET author_token_id = ? WHERE spec_id = ?').run(tokenId, spec)
  }

  it('başkası açtı, güncel sürümü kimliği yazdı (başka token)', async () => {
    const { p, old, gate } = await scenario()
    const spec = await create(null, p.id)
    await revise(old, spec)
    const id = await fail(gate, spec, 2)
    setVersionToken(spec, null)
    await refused(old, spec, id)
  })

  it('güncel sürümün kayıtlı tokenı bu token', async () => {
    const { p, old, gate } = await scenario()
    const spec = await create(null, p.id)
    const id = await fail(gate, spec, 1)
    setVersionToken(spec, old.tokenId)
    await refused(old, spec, id)
  })

  it('yazarlık yoksa bulguyu kapatır', async () => {
    const { p, old, gate } = await scenario()
    const spec = await create(null, p.id)
    const r = await close(old, spec, await fail(gate, spec, 1))
    expect(r.statusCode, r.body).toBe(200)
  })
})

describe('AC-9 duraklatılmış token', () => {
  const paused = async (a: Agent) => {
    w.env.db.prepare("UPDATE agent_token SET paused_at = ?, paused_reason = 'restore' WHERE id = ?").run(w.env.clock.now().toISOString(), a.tokenId)
    return w.ceo('POST', `/agents/${a.id}/tokens/${a.tokenId}:resume`)
  }
  const pausedAt = (a: Agent) => (w.env.db.prepare('SELECT paused_at FROM agent_token WHERE id = ?').get(a.tokenId) as { paused_at: string | null }).paused_at

  it('eski kapı tokenı 409 rule_violation alır ve duraklatılmış kalır', async () => {
    await setup()
    const old = await w.legacyAgent('old-critic', ['read', 'gate:spec-critic'])
    const r = await paused(old)
    expect([r.statusCode, problem(r).code], r.body).toEqual([409, 'rule_violation'])
    expect(pausedAt(old)).not.toBeNull()
  })

  it.each([['worker', ['read', 'write:specs']], ['agency-gate', ['read', 'gate:spec-critic']]] as const)('%s etkinleşir', async (id, scopes) => {
    await setup()
    const a = await w.agent(id, [...scopes])
    expect((await paused(a)).statusCode).toBe(204)
    expect(pausedAt(a)).toBeNull()
  })
})

describe('AC-10 eski kapı yetkisi açılıştan 90 gün sürer', () => {
  const SCOPES = ['read', 'write:comments', 'gate:spec-critic']

  it('90. günden bir saniye önce kapı sonucu yazar', async () => {
    const { spec } = await setup()
    const old = await w.legacyAgent('old-critic', SCOPES)
    age(old.tokenId, 90 * DAY - 1000)
    expect((await w.gate(old, spec, 'spec-critic')).statusCode).toBe(200)
  })

  it('90 gün dolunca 403 scope_missing; öteki yetkiler çalışır, listeden kapı kapsamı kalkar, token yeniden etkinleşir', async () => {
    const { spec } = await setup()
    const old = await w.legacyAgent('old-critic', SCOPES)
    age(old.tokenId, 90 * DAY)
    const gate = async () => {
      const r = await w.gate(old, spec, 'spec-critic')
      expect([r.statusCode, problem(r).code], r.body).toEqual([403, 'scope_missing'])
    }
    await gate()
    expect((await old.req('GET', `/specs/${spec}`)).statusCode).toBe(200)
    expect((await listed('old-critic')).scopes).toEqual(['read', 'write:comments'])
    expect((await w.ceo('POST', `/agents/old-critic/tokens/${old.tokenId}:pause`, { body: { reason: 'deneme' } })).statusCode).toBe(204)
    expect((await w.ceo('POST', `/agents/old-critic/tokens/${old.tokenId}:resume`)).statusCode).toBe(204)
    await gate()
  })

  it.each([['ileri tarihli', '2999-01-01T00:00:00.000Z'], ['okunamayan', 'tarih-degil']])('%s açılış zamanı olan tokenda kapı kapsamı geçerli sayılmaz', async (_name, createdAt) => {
    const { spec } = await setup()
    const old = await w.legacyAgent('old-critic', SCOPES)
    w.env.db.prepare('UPDATE agent_token SET created_at = ? WHERE id = ?').run(createdAt, old.tokenId)
    const r = await w.gate(old, spec, 'spec-critic')
    expect([r.statusCode, problem(r).code], r.body).toEqual([403, 'scope_missing'])
    expect((await listed('old-critic')).scopes).toEqual(['read', 'write:comments'])
  })

  it('agency-gate tokenına yaş sınırı bu yolla uygulanmaz', async () => {
    const { spec } = await setup()
    const gate = await w.agent('agency-gate', ['read', 'gate:spec-critic'])
    age(gate.tokenId, 200 * DAY)
    expect((await w.gate(gate, spec, 'spec-critic')).statusCode).toBe(200)
  })
})

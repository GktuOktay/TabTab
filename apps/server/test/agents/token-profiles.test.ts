import { AGENCY_GATE_SCOPES, WORKER_AGENT_SCOPES } from '@tabtab/domain'
import { afterEach, describe, expect, it } from 'vitest'
import { body, recEnv, type RecEnv } from '../records/env.js'
import { problem } from '../work/env.js'

// spec-0040 REQ-1..3: kapı kapsamı agency-gate kimliğiyle verilir; şablonlar ortak sabittendir.
let w: RecEnv
afterEach(async () => w?.close())

const GATES = ['gate:spec-critic', 'gate:appsec', 'gate:architecture-board']
const newAgent = async (id: string) => expect((await w.ceo('POST', '/agents', { body: { id, displayName: id } })).statusCode).toBe(201)
const grant = (scopes: readonly string[], ttlDays = 14) => ({ scopes: [...scopes], projects: ['*'], ttlDays })
const post = (id: string, g: object) => w.ceo('POST', `/agents/${id}/tokens`, { body: g })
const options = (id: string, g: object) => w.ceo('POST', '/sign/options', { body: { subjectType: 'token', subjectId: id, bind: g } })
const refused = (r: Awaited<ReturnType<typeof post>>, path: string) => {
  expect([r.statusCode, problem(r).code], r.body).toEqual([422, 'validation_failed'])
  expect(problem(r).errors![0]!.path).toBe(path)
}

describe('AC-1 kapı kapsamı agency-gate kimliğiyle verilir', () => {
  it.each(['claude-code', 'spec-critic'])('%s: token isteği ve meydan okuma 422 alır, satır yazılmaz', async (id) => {
    w = await recEnv()
    await newAgent(id)
    for (const gate of GATES) {
      refused(await post(id, grant(['read', gate])), 'scopes')
      refused(await options(id, grant(['read', gate])), 'scopes')
    }
    expect(w.count('agent_token')).toBe(0)
  })

  it('aynı kapılarla agency-gate isteği kabul edilir', async () => {
    w = await recEnv()
    await newAgent('agency-gate')
    expect((await options('agency-gate', grant(['read', ...GATES]))).statusCode).toBe(200)
    expect((await post('agency-gate', grant(['read', ...GATES]))).statusCode).toBe(201)
  })
})

describe('AC-2 agency-gate şablonu', () => {
  it('yedi kapsam ve read içeren alt küme kabul edilir', async () => {
    w = await recEnv()
    await newAgent('agency-gate')
    expect(AGENCY_GATE_SCOPES).toHaveLength(7)
    expect((await post('agency-gate', grant(AGENCY_GATE_SCOPES, 90))).statusCode).toBe(201)
    expect((await post('agency-gate', grant(['read', 'write:issues']))).statusCode).toBe(201)
  })

  it.each([
    ['write:specs', ['read', 'write:specs'], 14, 'scopes'],
    ['write:approvals', ['read', 'write:approvals'], 14, 'scopes'],
    ['read yok', ['write:comments'], 14, 'scopes'],
    ['91 gün', ['read'], 91, 'ttlDays'],
  ] as const)('%s: istek ve meydan okuma 422', async (_name, scopes, ttl, path) => {
    w = await recEnv()
    await newAgent('agency-gate')
    refused(await post('agency-gate', grant(scopes, ttl)), path)
    refused(await options('agency-gate', grant(scopes, ttl)), path)
    expect(w.count('agent_token')).toBe(0)
  })

  it('tek projeyle sınırlı istek ve meydan okuma projects alanında 422 alır', async () => {
    w = await recEnv()
    await newAgent('agency-gate')
    const g = { ...grant(['read']), projects: [(await w.project()).id] }
    refused(await post('agency-gate', g), 'projects')
    refused(await options('agency-gate', g), 'projects')
    expect(w.count('agent_token')).toBe(0)
  })

  it('çalışan ajan şablonu kabul edilir ve tek tık bağlantının varsayılanıdır', async () => {
    w = await recEnv()
    await newAgent('worker')
    expect((await post('worker', grant(WORKER_AGENT_SCOPES))).statusCode).toBe(201)
    const out = await w.ceo('POST', '/setup/claude-connect', { body: {} })
    expect(out.statusCode, out.body).toBe(200)
    const list = body<Array<{ id: string; tokens: Array<{ scopes: string[] }> }>>(await w.ceo('GET', '/agents'))
    expect(list.find((a) => a.id === 'claude-code')!.tokens[0]!.scopes).toEqual([...WORKER_AGENT_SCOPES].sort())
  })
})

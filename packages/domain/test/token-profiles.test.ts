import { describe, expect, it } from 'vitest'
import {
  ACTIONS, AGENCY_GATE_ACTIONS, AGENCY_GATE_AGENT_ID, AGENCY_GATE_SCOPES, WORKER_AGENT_SCOPES, authorize, canReplyToQuestion, canWithdraw,
  type Scope,
} from '../src/index.js'
import { CEO, agent, mkQuestion } from './fixtures.js'

const ALL: Scope[] = ['read', 'write:issues', 'write:questions', 'write:specs', 'write:comments', 'write:docs', 'write:approvals', 'write:projects', 'gate:spec-critic', 'gate:appsec', 'gate:architecture-board']
const ALLOWED = [
  'readRecords', 'readWorkSummary',
  'passGate', 'closeFinding',
  'addComment', 'addIssueComment', 'addDocComment', 'sendMessage', 'answerDiagramPin',
  'createIssue', 'updateIssue',
  'createQuestion', 'replyToQuestion', 'withdrawQuestion',
]
const gateAgent = agent(AGENCY_GATE_AGENT_ID, ALL)

describe('spec-0040 token şablonları', () => {
  it('kapı ajanı şablonu yedi kapsamdır', () => {
    expect(AGENCY_GATE_SCOPES).toEqual(['read', 'write:comments', 'write:questions', 'write:issues', 'gate:spec-critic', 'gate:appsec', 'gate:architecture-board'])
  })

  it('çalışan ajan şablonu yedi kapsamdır; kapı ve proje açma kapsamı içermez', () => {
    expect(WORKER_AGENT_SCOPES).toEqual(['read', 'write:issues', 'write:questions', 'write:specs', 'write:comments', 'write:docs', 'write:approvals'])
  })
})

describe('spec-0040 kapı ajanının eylem listesi', () => {
  it('bütün kapsamlarla izinli eylemler listeye birebir eşittir', () => {
    const allowed = Object.keys(ACTIONS).filter((a) => authorize(gateAgent, a, { gate: 'appsec' }).ok)
    expect(allowed.sort()).toEqual([...ALLOWED].sort())
    expect([...AGENCY_GATE_ACTIONS].sort()).toEqual([...ALLOWED].sort())
  })

  it('listede olmayan ajan eylemi scope_missing, yalnız CEO eylemi agent_not_allowed döner', () => {
    for (const [name, def] of Object.entries(ACTIONS)) {
      if (ALLOWED.includes(name)) continue
      expect(authorize(gateAgent, name, { gate: 'appsec' }), name).toMatchObject({ ok: false, status: 403, code: def.agent ? 'scope_missing' : 'agent_not_allowed' })
    }
  })

  it('liste kapsamın yerine geçmez: kapsamsız izinli eylem scope_missing döner', () => {
    for (const name of ALLOWED) expect(authorize(agent(AGENCY_GATE_AGENT_ID, []), name, { gate: 'appsec' }), name).toMatchObject({ ok: false, code: 'scope_missing' })
  })

  it('başka kimliklerin sonuçları değişmez', () => {
    for (const [name, def] of Object.entries(ACTIONS)) {
      const r = authorize(agent('business-analyst', ALL), name, { gate: 'appsec' })
      expect(r.ok ? 'ok' : r.code, name).toBe(def.agent ? 'ok' : 'agent_not_allowed')
      expect(authorize(CEO, name, { gate: 'appsec', assertion: true }).ok, name).toBe(true)
    }
  })
})

describe('spec-0040 kapı ajanının soru sahipliği', () => {
  const own = { askedBy: AGENCY_GATE_AGENT_ID }
  const other = { askedBy: 'business-analyst' }
  const waiting = { status: 'clarification_requested' } as const

  it('kendi sorusunu yanıtlar ve geri çeker', () => {
    expect(canReplyToQuestion(mkQuestion({ ...waiting, ...own }), 'yanıt', gateAgent).ok).toBe(true)
    expect(canWithdraw(mkQuestion(own), 'gerekçe', gateAgent).ok).toBe(true)
  })

  it('başkasının sorusunda, durumu ne olursa olsun, scope_missing alır', () => {
    for (const status of ['open', 'clarification_requested', 'answered'] as const) {
      const q = mkQuestion({ status, ...other })
      expect(canReplyToQuestion(q, 'yanıt', gateAgent), status).toMatchObject({ ok: false, status: 403, code: 'scope_missing' })
      expect(canWithdraw(q, 'gerekçe', gateAgent), status).toMatchObject({ ok: false, status: 403, code: 'scope_missing' })
    }
  })

  it('öteki ajanlar başkasının sorusunu bugünkü gibi yanıtlar; geri çekme agent_not_allowed kalır', () => {
    const q = mkQuestion({ ...waiting, askedBy: 'qa-engineer' })
    expect(canReplyToQuestion(q, 'yanıt', agent('business-analyst')).ok).toBe(true)
    expect(canWithdraw(q, 'gerekçe', agent('business-analyst'))).toMatchObject({ ok: false, code: 'agent_not_allowed' })
  })
})

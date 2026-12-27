import { describe, expect, it } from 'vitest'
import { ACTIONS, AGENT_ACTIONS, authorize, can, canAccessProject, type Principal, type Scope } from '../src/index.js'

const agent = (scopes: Scope[], projects: string[] | '*' = '*', agentId = 'business-analyst'): Principal => ({ kind: 'agent', agentId, tokenId: `t-${agentId}`, scopes, projects })
const CEO: Principal = { kind: 'ceo' }
const WRITE: Scope[] = ['read', 'write:issues', 'write:questions', 'write:specs', 'write:comments', 'write:approvals']

describe('K-1 yetki matrisi', () => {
  it('AGENT_ACTIONS matristen türetilir; imza, onay, cevap, karar, silme, ret ajan için yok', () => {
    for (const a of ['signSpec', 'decideApproval', 'rejectSpec', 'requestSpecChange', 'acceptDecision', 'supersedeDecision', 'deleteCycle', 'deleteModule', 'answerQuestion', 'requestClarification', 'convertQuestionToDecision', 'archiveIssue', 'completeExpectation', 'setVisibility', 'createProject', 'createAgentToken']) {
      expect(AGENT_ACTIONS.has(a), a).toBe(false)
    }
    for (const a of ['createIssue', 'createQuestion', 'reviseSpec', 'passGate', 'addComment', 'submitSpec', 'withdrawQuestion', 'requestApproval', 'replyToQuestion']) expect(AGENT_ACTIONS.has(a), a).toBe(true)
    expect([...AGENT_ACTIONS].every((a) => ACTIONS[a].agent)).toBe(true)
  })

  it('CEO matristeki her eylemi yapar (C+W: oturum yeter; passkey yalnız politika isterse şart)', () => {
    for (const [name, def] of Object.entries(ACTIONS)) {
      const r = authorize(CEO, name, { gate: 'appsec', assertion: true })
      expect(r.ok, name).toBe(true)
      if (def.webauthn) expect(authorize(CEO, name, { gate: 'appsec' }).ok, name).toBe(true)
      if (def.webauthn) expect(authorize(CEO, name, { gate: 'appsec', requireAssertion: true })).toMatchObject({ ok: false, code: 'webauthn_required', status: 403 })
    }
  })

  it('spec-0029 REQ-5/REQ-8: özet yazma write:issues ister, okuma read yeter ve denetlenmez', () => {
    expect(authorize(agent(['read']), 'saveWorkSummary')).toMatchObject({ ok: false, code: 'scope_missing' })
    expect(authorize(agent(['write:issues']), 'saveWorkSummary')).toMatchObject({ ok: true })
    expect(authorize(agent(['read']), 'readWorkSummary')).toMatchObject({ ok: true })
    expect(ACTIONS.readWorkSummary).toMatchObject({ mutating: false, audited: false })
  })

  it('T-21 eylemleri: okundu işaretleme, sayaç, denetim doğrulaması, imza listesi yalnız CEO ve salt okunur; beklenen ekleme ajan (write:issues)', () => {
    for (const a of ['markNotificationsRead', 'readCounters', 'verifyAudit', 'readSignatures']) {
      expect(AGENT_ACTIONS.has(a), a).toBe(false)
      expect(ACTIONS[a]).toMatchObject({ mutating: false, audited: false })
    }
    expect(AGENT_ACTIONS.has('createExpectation')).toBe(true)
    expect(authorize(agent(['read']), 'createExpectation')).toMatchObject({ ok: false, code: 'scope_missing' })
    expect(authorize(agent(['write:issues']), 'createExpectation')).toMatchObject({ ok: true })
  })

  it('spec-0011 AC-3: agentCreateProject yalnız write:projects kapsamlı ajan; createProject/initProject/updateProject CEO-only', () => {
    expect(ACTIONS.agentCreateProject).toMatchObject({ agent: true, scope: 'write:projects', mutating: true, audited: true })
    expect(AGENT_ACTIONS.has('agentCreateProject')).toBe(true)
    expect(authorize(agent(WRITE), 'agentCreateProject')).toMatchObject({ ok: false, code: 'scope_missing', status: 403 })
    expect(authorize(agent([...WRITE, 'write:projects']), 'agentCreateProject')).toMatchObject({ ok: true })
    expect(authorize(CEO, 'agentCreateProject')).toMatchObject({ ok: true })
    for (const a of ['createProject', 'initProject', 'updateProject']) {
      expect(AGENT_ACTIONS.has(a), a).toBe(false)
      expect(authorize(agent([...WRITE, 'write:projects']), a), a).toMatchObject({ ok: false, code: 'agent_not_allowed', status: 403 })
    }
  })

  it('bilinmeyen eylem herkes için 403 forbidden', () => {
    expect(authorize(CEO, 'yok')).toMatchObject({ ok: false, code: 'forbidden', status: 403 })
    expect(authorize(agent(WRITE), 'yok')).toMatchObject({ ok: false, code: 'forbidden' })
  })

  it('ajan CEO-eylemi: 403 agent_not_allowed', () => {
    expect(authorize(agent(WRITE), 'signSpec', { assertion: true })).toMatchObject({ ok: false, code: 'agent_not_allowed', status: 403 })
  })

  it('sistem principal\'ı kullanıcı eylemi yapamaz', () => {
    expect(authorize({ kind: 'system', job: 'verify-audit' }, 'createIssue')).toMatchObject({ ok: false, code: 'agent_not_allowed' })
  })

  it('müşteri görünümü yazmayı reddeder', () => {
    expect(authorize({ kind: 'ceo', customerView: true }, 'createIssue')).toMatchObject({ ok: false, code: 'customer_view_readonly' })
    expect(authorize({ kind: 'ceo', customerView: false }, 'createIssue').ok).toBe(true)
  })
})

describe('K-1 kapsam ve proje', () => {
  it('read token ile yazma: 403 scope_missing', () => {
    expect(authorize(agent(['read']), 'createIssue', { projectId: 'sr' })).toMatchObject({ ok: false, code: 'scope_missing', status: 403 })
    expect(authorize(agent(['read', 'write:issues']), 'createIssue', { projectId: 'sr' }).ok).toBe(true)
  })

  it('kapsam eylem başına: write:issues ile soru açılamaz', () => {
    expect(authorize(agent(['write:issues']), 'createQuestion')).toMatchObject({ code: 'scope_missing' })
    expect(authorize(agent(['write:questions']), 'createQuestion').ok).toBe(true)
  })

  it('token projeleri dışı kayıt: 404 not_found (kapsam doğru olsa da)', () => {
    const a = agent(WRITE, ['sr'])
    expect(authorize(a, 'createIssue', { projectId: 'sr' }).ok).toBe(true)
    expect(authorize(a, 'createIssue', { projectId: 'ia' })).toMatchObject({ ok: false, code: 'not_found', status: 404 })
    expect(canAccessProject(agent(WRITE, '*'), 'ia')).toBe(true)
    expect(canAccessProject(CEO, 'ia')).toBe(true)
  })

  it('kapı yazımı yalnız gate:<ad> kapsamıyla; ad eşleşmesi aranmaz (K-12)', () => {
    expect(authorize(agent(WRITE), 'passGate', { gate: 'appsec' })).toMatchObject({ ok: false, code: 'scope_missing' })
    expect(authorize(agent([...WRITE, 'gate:spec-critic'], '*', 'spec-critic-2'), 'passGate', { gate: 'spec-critic' }).ok).toBe(true)
    expect(authorize(agent([...WRITE, 'gate:spec-critic'], '*', 'appsec'), 'passGate', { gate: 'appsec' })).toMatchObject({ code: 'scope_missing' })
    expect(authorize(agent(WRITE), 'passGate')).toMatchObject({ code: 'scope_missing' })
  })

  it('can(): arayüz kolaylığı', () => {
    expect(can(CEO, 'signSpec')).toBe(true)
    expect(can(agent(WRITE), 'signSpec')).toBe(false)
  })
})

describe('spec-0018 REQ-2: arşiv eylemleri yalnız CEO', () => {
  const ARCHIVE = ['archiveProject', 'unarchiveProject', 'readArchivePreview']
  it('üç eylem matriste ve ajan için yok', () => {
    for (const a of ARCHIVE) {
      expect(ACTIONS[a], a).toBeDefined()
      expect(ACTIONS[a]!.agent, a).toBe(false)
      expect(AGENT_ACTIONS.has(a), a).toBe(false)
    }
    expect(ACTIONS.archiveProject).toMatchObject({ mutating: true, audited: true })
    expect(ACTIONS.unarchiveProject).toMatchObject({ mutating: true, audited: true })
    expect(ACTIONS.readArchivePreview).toMatchObject({ mutating: false, audited: false })
  })
  it('ajan her kapsamla agent_not_allowed 403; CEO yapar; müşteri görünümü yazamaz ama önizlemeyi okuyabilir', () => {
    for (const a of ARCHIVE) {
      expect(authorize(agent([...WRITE, 'write:projects']), a), a).toMatchObject({ ok: false, code: 'agent_not_allowed', status: 403 })
      expect(authorize({ kind: 'system', job: 'x' }, a, {}), a).toMatchObject({ ok: false, code: 'agent_not_allowed' })
      expect(authorize(CEO, a).ok, a).toBe(true)
    }
    expect(authorize({ kind: 'ceo', customerView: true }, 'archiveProject')).toMatchObject({ ok: false, code: 'customer_view_readonly' })
  })
})

describe('spec-0029 AC-5: kaldırılan eylemler', () => {
  it('runner ve ajan kiti eylemleri matriste yok', () => {
    for (const a of ['readAgentInbox', 'recordRunnerRun', 'recordRunnerStart', 'readRunner', 'setRunnerSettings', 'addRunnerBaseline', 'readAgentKit']) {
      expect(Object.keys(ACTIONS), a).not.toContain(a)
    }
  })
})

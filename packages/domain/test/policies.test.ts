import { describe, expect, it } from 'vitest'
import { authorize, checkPolicyChange, effectiveMode, isImmutable, policyKindFor, POLICY_DEFAULT, POLICY_FLOOR, POLICY_KINDS, POLICY_MODES, strictness, type Principal } from '../src/index.js'

const CEO: Principal = { kind: 'ceo' }
const AGENT: Principal = { kind: 'agent', agentId: 'dev', tokenId: 't-dev', scopes: ['read', 'write:approvals'], projects: '*' }

describe('onay politikası (WP-14)', () => {
  it('her tür için varsayılan, alt sınırdan gevşek değildir', () => {
    for (const k of POLICY_KINDS) expect(strictness(POLICY_DEFAULT[k]), k).toBeGreaterThanOrEqual(strictness(POLICY_FLOOR[k]))
  })

  it('spec imzası, para ve kalıcı silme en az oturum onayı ister; passkey isteğe bağlıdır (ADR-0008)', () => {
    for (const k of ['spec_sign', 'money', 'permanent_delete'] as const) {
      expect(isImmutable(k)).toBe(false)
      expect(POLICY_FLOOR[k]).toBe('session')
      const r = checkPolicyChange(k, 'auto')
      expect(r.ok).toBe(false)
      if (!r.ok) expect([r.status, r.code, r.fields?.[0]?.code]).toEqual([422, 'validation_failed', 'below_floor'])
      expect(checkPolicyChange(k, 'session').ok).toBe(true)
      expect(checkPolicyChange(k, 'webauthn').ok).toBe(true)
    }
  })

  it('spec-0011 AC-10: agent_project_create varsayılan ve alt sınır auto; her kip kabul; policyKindFor onu döndürmez', () => {
    expect(POLICY_KINDS).toContain('agent_project_create')
    expect(POLICY_DEFAULT.agent_project_create).toBe('auto')
    expect(POLICY_FLOOR.agent_project_create).toBe('auto')
    expect(isImmutable('agent_project_create')).toBe(false)
    expect(effectiveMode('agent_project_create')).toEqual({ mode: 'auto', source: 'default' })
    expect(effectiveMode('agent_project_create', { global: 'session' })).toEqual({ mode: 'session', source: 'global' })
    for (const m of POLICY_MODES) expect(checkPolicyChange('agent_project_create', m).ok).toBe(true)
    for (const t of ['imza', 'push', 'deploy', 'silme'] as const) for (const g of [undefined, 'push', 'merge', 'tag', 'deploy'] as const) expect(policyKindFor(t, g)).not.toBe('agent_project_create')
  })

  it('git etiketi oturum onayına ya da otomatiğe indirilebilir; push/merge/deploy otomatiğe inemez', () => {
    expect(checkPolicyChange('git_tag', 'session').ok).toBe(true)
    expect(checkPolicyChange('git_tag', 'auto').ok).toBe(true)
    for (const k of ['git_push', 'git_merge', 'deploy', 'prod_config_change'] as const) {
      expect(checkPolicyChange(k, 'session').ok).toBe(true)
      expect(checkPolicyChange(k, 'auto').ok).toBe(false)
    }
  })

  it('etkin kip: proje geçersiz kılması > genel > varsayılan', () => {
    expect(effectiveMode('git_tag')).toEqual({ mode: 'session', source: 'default' })
    expect(effectiveMode('git_tag', { global: 'session' })).toEqual({ mode: 'session', source: 'global' })
    expect(effectiveMode('git_tag', { global: 'session', project: 'webauthn' })).toEqual({ mode: 'webauthn', source: 'project' })
    expect(effectiveMode('git_tag', { global: 'session', project: 'auto' })).toEqual({ mode: 'auto', source: 'project' })
  })

  it('etkin kip alt sınırın altına inmez (bozuk satır olsa bile)', () => {
    expect(effectiveMode('money', { global: 'auto' }).mode).toBe('session')
    expect(effectiveMode('spec_sign', { project: 'auto' }).mode).toBe('session')
    expect(effectiveMode('spec_sign', { project: 'webauthn' }).mode).toBe('webauthn')
    expect(effectiveMode('git_push', { project: 'auto' }).mode).toBe('session')
  })

  it('onay türü ve git eylemi politika türüne eşlenir', () => {
    expect(policyKindFor('push', 'push')).toBe('git_push')
    expect(policyKindFor('push', 'merge')).toBe('git_merge')
    expect(policyKindFor('push', 'tag')).toBe('git_tag')
    expect(policyKindFor('deploy', 'deploy')).toBe('deploy')
    expect(policyKindFor('deploy')).toBe('deploy')
    expect(policyKindFor('push')).toBe('git_push')
    expect(policyKindFor('silme')).toBe('permanent_delete')
    expect(policyKindFor('imza')).toBe('spec_sign')
  })

  it('tüm kip değerleri sıralıdır', () => {
    expect(POLICY_MODES.map(strictness)).toEqual([2, 1, 0])
  })

  it('yetki: politikayı yalnız CEO oturumuyla değiştirir; ajan değiştiremez', () => {
    expect(authorize(CEO, 'setApprovalPolicy').ok).toBe(true)
    expect(authorize(CEO, 'setApprovalPolicy', { requireAssertion: true }).ok).toBe(false)
    expect(authorize(CEO, 'setApprovalPolicy', { assertion: true, requireAssertion: true }).ok).toBe(true)
    const a = authorize(AGENT, 'setApprovalPolicy', { assertion: true })
    expect(a.ok).toBe(false)
    if (!a.ok) expect(a.code).toBe('agent_not_allowed')
  })
})

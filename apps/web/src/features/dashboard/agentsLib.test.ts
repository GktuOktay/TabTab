import { describe, expect, it } from 'vitest'
import { DEFAULT_CLAUDE_SCOPES } from '../setup/AgentPanel.lib'
import { COPY, t } from './copy'
import { SCOPES, tokenFieldError } from './agentsLib'

describe('spec-0011 AC-1 (web): write:projects kapsamı', () => {
  it('SCOPES girdisi var; etiketi kopya anahtarından', () => {
    expect(SCOPES.find((s) => s.value === 'write:projects')?.label).toBe(t('agents.token.scope.projects.label'))
    expect(COPY['agents.token.scope.projects.label']).toBe('Proje açma')
  })
  it('DEFAULT_CLAUDE_SCOPES write:projects ve gate:* içermez', () => {
    expect(DEFAULT_CLAUDE_SCOPES).not.toContain('write:projects')
    expect(DEFAULT_CLAUDE_SCOPES.some((s) => s.startsWith('gate:'))).toBe(false)
  })
})

describe('tokenFieldError: 422 alan eşlemesi', () => {
  const r = (fields: string[], status = 422) => ({ status, fields })
  it('scopes -> allProjects, ttlDays -> ttl (yalnız write:projects işaretliyken)', () => {
    expect(tokenFieldError(r(['scopes']), ['read', 'write:projects'])).toEqual({ field: 'scopes', key: 'agents.token.scope.projects.error.allProjects' })
    expect(tokenFieldError(r(['ttlDays']), ['write:projects'])).toEqual({ field: 'ttlDays', key: 'agents.token.scope.projects.error.ttl' })
  })
  it('kapsam işaretsiz, 422 değil ya da alan yok -> null', () => {
    expect(tokenFieldError(r(['scopes']), ['read'])).toBeNull()
    expect(tokenFieldError(r(['scopes'], 400), ['write:projects'])).toBeNull()
    expect(tokenFieldError({ status: 422 }, ['write:projects'])).toBeNull()
  })
})

describe('A-6: mock token oluşturma sunucu kuralıyla 422 döner', () => {
  it('write:projects + proje listesi -> scopes; > 90 gün -> ttlDays; geçerli -> ok; AGENT_ACTIONS agentCreateProject içerir, BASE_SCOPES write:projects içermez', async () => {
    const { createMockRepo } = await import('../../repo/mock')
    const { AGENT_ACTIONS } = await import('../../mocks/store')
    const { mockAgent } = await import('../../mocks/principal')
    const repo = createMockRepo()
    const base = { scopes: ['read', 'write:projects'] as never, projects: '*' as const, ttlDays: 30 }
    expect(await repo.agents.createToken('claude-code', { ...base, projects: ['P1'] })).toMatchObject({ ok: false, status: 422, fields: ['scopes'] })
    expect(await repo.agents.createToken('claude-code', { ...base, ttlDays: 91 })).toMatchObject({ ok: false, status: 422, fields: ['ttlDays'] })
    expect((await repo.agents.createToken('claude-code', base)).ok).toBe(true)
    expect(AGENT_ACTIONS.has('agentCreateProject')).toBe(true)
    expect(AGENT_ACTIONS.has('createProject')).toBe(false)
    expect(mockAgent('x').kind === 'agent' && (mockAgent('x') as { scopes: string[] }).scopes).not.toContain('write:projects')
  })
})

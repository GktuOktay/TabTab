import { describe, expect, it } from 'vitest'
import { ACTIONS, SCOPES, SCOPE_KEYS, buildPermissionGuide } from '../src/index.js'

const guide = buildPermissionGuide([])
const EXPECTED_SCOPES = ['read', 'write:issues', 'write:questions', 'write:specs', 'write:comments', 'write:docs', 'write:approvals', 'write:projects', 'gate:spec-critic', 'gate:appsec', 'gate:architecture-board']

describe('AC-3 insan satırları', () => {
  it('her ACTIONS anahtarı tam bir satır; beklenen değerler testin kendi döngüsüyle', () => {
    const names = guide.human.map((r) => r.action)
    expect(new Set(names).size).toBe(names.length)
    expect([...names].sort()).toEqual(Object.keys(ACTIONS).sort())
    expect(names.length).toBeGreaterThan(0)
    for (const [name, def] of Object.entries(ACTIONS)) {
      const row = guide.human.find((r) => r.action === name)
      expect(row, name).toBeDefined()
      expect(row!.customerView, name).toBe(def.mutating ? 'yok' : 'okuma')
      expect(row!.webauthn, name).toBe(def.webauthn === true)
    }
  })
})

describe('AC-4 kapsamlar', () => {
  it('SCOPES sabit sıralı 11 literal ve SCOPE_KEYS anahtarlarından türer', () => {
    expect(SCOPES).toEqual(EXPECTED_SCOPES)
    expect(SCOPES).toEqual(Object.keys(SCOPE_KEYS))
    expect(guide.agentScopes.map((r) => r.scope)).toEqual(EXPECTED_SCOPES)
  })
  it('her kapsam satırı bağımsız süzülen eylem kümesine eşit; gate eylemleri üç kapıda', () => {
    for (const row of guide.agentScopes) {
      const expected = Object.entries(ACTIONS)
        .filter(([, d]) => d.agent && (d.scope === row.scope || (row.scope.startsWith('gate:') && d.scope === 'gate')))
        .map(([a]) => a)
        .sort()
      expect([...row.actions].sort(), row.scope).toEqual(expected)
    }
    for (const g of ['gate:spec-critic', 'gate:appsec', 'gate:architecture-board']) {
      const acts = guide.agentScopes.find((r) => r.scope === g)!.actions
      expect(acts).toContain('passGate')
      expect(acts).toContain('closeFinding')
    }
  })
  it('agent:false her eylem yapamadığı listesinde, başkası yok', () => {
    const expected = Object.entries(ACTIONS).filter(([, d]) => !d.agent).map(([a]) => a).sort()
    expect([...guide.agentCannot].sort()).toEqual(expected)
    expect(expected.length).toBeGreaterThan(0)
  })
})

describe('AC-7 örnek satırlar', () => {
  it('acceptDecision ek passkey; answerQuestion yok; readRecords okuma; createIssue yok', () => {
    const row = (a: string) => guide.human.find((r) => r.action === a)
    expect(row('acceptDecision')?.webauthn).toBe(true)
    expect(row('answerQuestion')?.webauthn).toBe(false)
    expect(row('readRecords')?.customerView).toBe('okuma')
    expect(row('createIssue')?.customerView).toBe('yok')
  })
})

describe('MCP satırları', () => {
  it('yapısal girdiden ada göre sıralı satır üretir', () => {
    const g = buildPermissionGuide([
      { name: 'b', title: 'B', action: 'createIssue', write: true, scope: 'write:issues' },
      { name: 'a', title: 'A', action: 'readRecords', write: false, scope: 'read' },
    ])
    expect(g.mcp).toEqual([
      { name: 'a', title: 'A', action: 'readRecords', mode: 'okur', scope: 'read' },
      { name: 'b', title: 'B', action: 'createIssue', mode: 'yazar', scope: 'write:issues' },
    ])
  })
})

import { describe, expect, it } from 'vitest'
import { gateReportHash, gateWriters, needsOsNotice } from './signHelpers'

describe('gateWriters (sunucudan gelen KR-1 alanları)', () => {
  const accounts = [{ id: 'appsec', tokens: [{ id: 'T1', prefix: 'tt_agent_01J9Z3' }] }]
  it('rozet sunucunun sharedTokenGates alanından; ajan adı gateAgents\'ten (token listede yoksa da)', () => {
    const w = gateWriters({ gateTokens: { appsec: 'T1', 'spec-critic': 'T9' }, gateAgents: { appsec: 'appsec', 'spec-critic': 'spec-critic' }, sharedTokenGates: ['appsec'] }, accounts)
    expect(w).toEqual([
      { gate: 'appsec', tokenId: 'T1', prefix: 'tt_agent_01J9Z3', agent: 'appsec', shared: true },
      { gate: 'spec-critic', tokenId: 'T9', prefix: '…T9', agent: 'spec-critic', shared: false },
    ])
  })
  it('istemci türetmez: sharedTokenGates yoksa aynı token olsa bile rozet yok', () => {
    expect(gateWriters({ gateTokens: { appsec: 'T1', 'spec-critic': 'T1' } }, accounts).every((x) => !x.shared)).toBe(true)
  })
  it('genel uyarı yalnız sunucu independent demediyse', () => {
    expect(needsOsNotice({ gateIndependence: 'same_os_user' })).toBe(true)
    expect(needsOsNotice({ gateIndependence: 'same_token' })).toBe(true)
    expect(needsOsNotice({ gateIndependence: 'independent' })).toBe(false)
    expect(needsOsNotice({})).toBe(false)
  })
})

describe('gateReportHash (AC-15)', () => {
  const hex = 'ab12cd34ef56' + '0'.repeat(52)
  it('64 hex -> ilk 12 hane, eksik degil', () => {
    expect(gateReportHash({ reportSha256: hex })).toEqual({ prefix: 'ab12cd34ef56', missing: false })
  })
  it('anahtar yok (sunucu null gondermez), null veya bos -> eksik', () => {
    for (const g of [{}, { reportSha256: null }, { reportSha256: '' }]) expect(gateReportHash(g)).toEqual({ prefix: null, missing: true })
  })
})

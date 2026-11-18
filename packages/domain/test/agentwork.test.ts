import { describe, expect, it } from 'vitest'
import { agentWorkStatus, authorize, claimRefusal, clampTtl, isLeaseExpired, leaseExpiresAt, orderAvailable, tokenState, type Principal } from '../src/index.js'

const NOW = '2026-11-18T10:00:00.000Z'
const agent = (scopes: Array<'read' | 'write:issues'>): Principal => ({ kind: 'agent', agentId: 'dev-a', tokenId: 'tk', scopes, projects: '*' })

describe('claimRefusal', () => {
  const base = { status: 'todo', assignee: null, paused: false, archived: false } as const
  it('todo + atanmamış alınır; kendi doing işi geri alınır', () => {
    expect(claimRefusal(base, 'dev-a')).toBeNull()
    expect(claimRefusal({ ...base, assignee: 'dev-a' }, 'dev-a')).toBeNull()
    expect(claimRefusal({ ...base, status: 'doing', assignee: 'dev-a' }, 'dev-a')).toBeNull()
  })
  it('engelli, duraklı, arşivli, başkasının, yanlış durumdaki iş reddedilir', () => {
    expect(claimRefusal({ ...base, status: 'blocked' }, 'dev-a')).toBe('blocked')
    expect(claimRefusal({ ...base, paused: true }, 'dev-a')).toBe('paused')
    expect(claimRefusal({ ...base, archived: true }, 'dev-a')).toBe('archived')
    expect(claimRefusal({ ...base, assignee: 'dev-b' }, 'dev-a')).toBe('assigned_other')
    expect(claimRefusal({ ...base, assignee: 'ceo' }, 'dev-a')).toBe('assigned_other')
    expect(claimRefusal({ ...base, status: 'doing' }, 'dev-a')).toBe('wrong_status')
    expect(claimRefusal({ ...base, status: 'backlog' }, 'dev-a')).toBe('wrong_status')
    expect(claimRefusal({ ...base, status: 'done' }, 'dev-a')).toBe('wrong_status')
  })
})

describe('kira', () => {
  it('TTL sınırlanır; bitiş ve süre dolumu', () => {
    expect(clampTtl(undefined)).toBe(900)
    expect(clampTtl(5)).toBe(60)
    expect(clampTtl(99_999)).toBe(3600)
    expect(clampTtl(undefined, 300)).toBe(300)
    expect(leaseExpiresAt(NOW, 120)).toBe('2026-11-18T10:02:00.000Z')
    expect(isLeaseExpired('2026-11-18T10:00:00.000Z', NOW)).toBe(true)
    expect(isLeaseExpired('2026-11-18T10:00:01.000Z', NOW)).toBe(false)
  })
})

describe('orderAvailable', () => {
  it('öncelik, sonra eski, sonra anahtar', () => {
    const items = [
      { key: 'A-3', priority: 'low', createdAt: '2026-01-01' },
      { key: 'A-2', priority: 'urgent', createdAt: '2026-01-02' },
      { key: 'A-1', priority: 'urgent', createdAt: '2026-01-01' },
      { key: 'A-4', priority: 'none', createdAt: '2025-01-01' },
    ]
    expect(orderAvailable(items).map((i) => i.key)).toEqual(['A-1', 'A-2', 'A-3', 'A-4'])
  })
})

describe('agentWorkStatus', () => {
  const live = { heartbeatAt: '2026-11-18T09:58:00.000Z', ttlSeconds: 900 }
  it('öncelik: duraklatıldı > takıldı > aktif > bekliyor', () => {
    expect(agentWorkStatus({ paused: true, claim: live, waitingOnCeo: 0, nowIso: NOW })).toBe('duraklatildi')
    expect(agentWorkStatus({ paused: false, claim: { ...live, heartbeatAt: '2026-11-18T09:50:00.000Z' }, waitingOnCeo: 0, nowIso: NOW })).toBe('takildi')
    expect(agentWorkStatus({ paused: false, claim: live, waitingOnCeo: 0, nowIso: NOW })).toBe('aktif')
    expect(agentWorkStatus({ paused: false, claim: live, waitingOnCeo: 2, nowIso: NOW })).toBe('bekliyor')
    expect(agentWorkStatus({ paused: false, claim: null, waitingOnCeo: 0, nowIso: NOW })).toBe('bekliyor')
  })
})

describe('tokenState', () => {
  const day = 86_400_000
  const at = (d: number) => new Date(Date.parse(NOW) + d * day).toISOString()
  it('en iyi token belirler', () => {
    expect(tokenState([], NOW).state).toBe('yok')
    expect(tokenState([{ expiresAt: at(30), revokedAt: null, pausedAt: null }], NOW).state).toBe('gecerli')
    expect(tokenState([{ expiresAt: at(3), revokedAt: null, pausedAt: null }], NOW).state).toBe('bitiyor')
    expect(tokenState([{ expiresAt: at(30), revokedAt: null, pausedAt: NOW }], NOW).state).toBe('duraklatildi')
    expect(tokenState([{ expiresAt: at(-1), revokedAt: null, pausedAt: null }], NOW).state).toBe('suresi-doldu')
    expect(tokenState([{ expiresAt: at(30), revokedAt: NOW, pausedAt: null }], NOW).state).toBe('iptal')
    expect(tokenState([{ expiresAt: at(30), revokedAt: NOW, pausedAt: null }, { expiresAt: at(20), revokedAt: null, pausedAt: null }], NOW)).toEqual({ state: 'gecerli', expiresAt: at(20) })
  })
})

describe('yetki: kilit eylemleri', () => {
  it('ajan alır/uzatır/bırakır (write:issues); CEO\'ya özel eylemler ajana kapalı', () => {
    for (const a of ['claimIssue', 'renewClaim', 'releaseClaim']) {
      expect(authorize(agent(['write:issues']), a).ok, a).toBe(true)
      expect(authorize(agent(['read']), a), a).toMatchObject({ ok: false, code: 'scope_missing' })
    }
    for (const a of ['forceReleaseClaim', 'setAgentWorkSettings', 'readAgentDesk']) {
      expect(authorize(agent(['write:issues']), a), a).toMatchObject({ ok: false, code: 'agent_not_allowed' })
      expect(authorize({ kind: 'ceo' }, a).ok, a).toBe(true)
    }
  })
})

import { beforeEach, describe, expect, it } from 'vitest'
import { useStore } from './store'
import { useFlagStore } from '../ui/flags'
import { mockAgent } from './principal'
import type { Spec } from '@tabtab/domain'

const st = () => useStore.getState()
const spec = (id: string) => st().specs.find((x) => x.id === id)!
const issue = (id: string) => st().issues.find((x) => x.id === id)!
const patchSpec = (id: string, patch: Partial<Spec>) => useStore.setState((s) => ({ specs: s.specs.map((x) => (x.id === id ? { ...x, ...patch } : x)) }))
const lastAudit = () => st().audit.at(-1)!

beforeEach(() => {
  st().resetMock()
  useFlagStore.setState({ flags: [], ringTick: 0 })
})

describe('SP-1: sessiz dönüş yok (store -> domain)', () => {
  it('olmayan/kapalı kayıtta answerQuestion, acceptDecision, requestSpecChange reddedilir ve denetlenir', () => {
    st().answerQuestion('yok', { optionId: 'a' })
    expect(lastAudit()).toMatchObject({ action: 'answerQuestion', result: 'reddedildi' })
    st().answerQuestion('s-14', { optionId: 'a' })
    st().answerQuestion('s-14', { optionId: 'a' }) // ikinci cevap: question_closed
    expect(lastAudit()).toMatchObject({ action: 'answerQuestion', result: 'reddedildi' })
    expect(st().acceptDecision('yok', 'a')).toBe(false)
    expect(lastAudit()).toMatchObject({ action: 'acceptDecision', result: 'reddedildi' })
    expect(st().requestSpecChange('yok', 'neden')).toBe(false)
    expect(lastAudit()).toMatchObject({ action: 'requestSpecChange', result: 'reddedildi' })
  })
})

describe('SP-8: durum makinesi submit', () => {
  it('draft spec submit ile review olur; draft dışı reddedilir; kapı yalnız review\'de', () => {
    patchSpec('spec-0005', { status: 'draft' })
    expect(st().passGate('spec-0005', 'appsec', 'passed', [], mockAgent('appsec'))).toBe(false) // draft'ta kapı yok
    expect(st().submitSpec('spec-0005')).toBe(true)
    expect(spec('spec-0005').status).toBe('review')
    expect(st().submitSpec('spec-0005')).toBe(false)
  })
  it('kapısız lane doğrudan awaiting_signature olur ve tek imza onayı açılır', () => {
    patchSpec('spec-0005', { status: 'draft', lane: 1, gates: spec('spec-0005').gates.map((g) => ({ ...g, status: 'na' as const })) })
    expect(st().submitSpec('spec-0005')).toBe(true)
    expect(spec('spec-0005').status).toBe('awaiting_signature')
    expect(st().approvals.filter((a) => a.specId === 'spec-0005' && a.status === 'pending' && a.type === 'imza')).toHaveLength(1)
  })
})

describe('SP-9: imza yalnız engel kaydı olan işleri önceki durumuna döndürür', () => {
  it('reviseSpec engel kaydı yazar; imza doing iş doing\'e, elle engelli iş dokunulmaz', () => {
    useStore.setState((s) => ({ issues: s.issues.map((t) => (t.id === 'sri-46' ? { ...t, status: 'doing' as const, stateId: 'sr-doing' } : t)) }))
    expect(st().reviseSpec('spec-0003', `${spec('spec-0003').body}\nek`, 'ek')).toBe(true)
    expect(issue('sri-46')).toMatchObject({ status: 'blocked', blockedBySpecId: 'spec-0003', blockedPrevStatus: 'doing' })
    const manual = st().createIssue({ projectId: 'sr', title: 'elle', status: 'backlog' })!
    st().moveIssue(manual.id, 'blocked')
    expect(issue(manual.id).blockedBySpecId).toBeNull()
    const a = mockAgent('spec-critic')
    const b = mockAgent('appsec')
    expect(st().passGate('spec-0003', 'spec-critic', 'passed', [], a)).toBe(true)
    expect(st().passGate('spec-0003', 'appsec', 'passed', [], b)).toBe(true)
    expect(st().signSpec('spec-0003').ok).toBe(true)
    expect(issue('sri-46').status).toBe('doing') // hep todo değil
    expect(issue(manual.id).status).toBe('blocked') // elle engelli etkilenmez
  })
})

describe('K-8 / K-12 / K-32 store entegrasyonu', () => {
  it('kapı kapsamı: ad eşleşmesi yetmez, kapsam şart; farklı agentId + gate kapsamı geçer', () => {
    patchSpec('spec-0005', { status: 'review' })
    expect(st().passGate('spec-0005', 'appsec', 'passed', [], mockAgent('appsec', { scopes: ['read'] }))).toBe(false)
    expect(lastAudit().summary).toContain('gate:appsec')
    expect(st().passGate('spec-0005', 'spec-critic', 'passed', [], mockAgent('spec-critic-2', { scopes: ['read', 'gate:spec-critic'] }))).toBe(true)
  })
  it('yazar kendi spec\'ine kapı yazamaz (self_review); sürümü yazan token da yazamaz (self_review_token)', () => {
    patchSpec('spec-0005', { status: 'review', author: 'business-analyst' })
    expect(st().passGate('spec-0005', 'appsec', 'passed', [], mockAgent('business-analyst', { scopes: ['gate:appsec'] }))).toBe(false)
    patchSpec('spec-0005', { author: 'baska', authorTokenId: 'tok-x' })
    expect(st().passGate('spec-0005', 'appsec', 'passed', [], mockAgent('appsec', { tokenId: 'tok-x' }))).toBe(false)
    expect(st().passGate('spec-0005', 'appsec', 'passed', [], mockAgent('appsec', { tokenId: 'tok-y' }))).toBe(true)
  })
  it('gizli karakterli revizyon reddedilir', () => {
    expect(st().reviseSpec('spec-0005', 'metin​gizli', 'not')).toBe(false)
    expect(lastAudit()).toMatchObject({ action: 'reviseSpec', result: 'reddedildi' })
    expect(st().reviseSpec('spec-0005', '<script>x</script>', 'not')).toBe(false)
  })
})

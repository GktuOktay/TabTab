import { describe, expect, it } from 'vitest'
import { blockRecord, canStart, planCreateIssue, planRevise, planSetParent, unsignedBound } from '../src/index.js'
import { CEO, mkIssue, mkSpec } from './fixtures.js'

// spec-0046 AC-7, AC-8: imza kaynağı `git` olan spec imza aranmadan işi başlatır; reddedilmişse her iki kipte de durdurur.
const git = { ...mkSpec({ id: 'spec-git', key: 'spec-git', status: 'awaiting_signature' }), signatureSource: 'git' as const }
const tab = { ...mkSpec({ id: 'spec-tab', key: 'spec-tab', status: 'awaiting_signature' }), signatureSource: 'tabtab' as const }
const rejected = { ...git, status: 'rejected' as const }
const both = mkIssue({ specRef: 'spec-git', refs: [{ kind: 'spec', id: 'spec-tab', label: 'spec-tab' }] })

describe('imza kaynağı git', () => {
  it.each(['draft', 'review', 'awaiting_signature', 'changes_requested'] as const)('%s spec işi durdurmaz', (status) => {
    const sp = { ...git, status }
    const t = mkIssue({ specRef: sp.id })
    const w = { specs: [sp], issues: [t] }
    expect(canStart(t, 'doing', w).ok).toBe(true)
    expect(planCreateIssue(t, 'todo', w)).toEqual({ status: 'todo', blockedBySpecId: null, blockedPrevStatus: null })
  })

  it('önceden engelli iş elle ilerletilebilir', () => {
    const t = mkIssue({ specRef: git.id, status: 'blocked', blockedBySpecId: git.id, blockedPrevStatus: 'todo' })
    expect(canStart(t, 'backlog', { specs: [git], issues: [t] }).ok).toBe(true)
    expect(canStart(t, 'doing', { specs: [git], issues: [t] }).ok).toBe(true)
  })

  it('iki spec: yalnız tabtab spec durdurur ve engel kaydı ona yazılır', () => {
    const w = { specs: [git, tab], issues: [both] }
    expect(unsignedBound(both, w.specs, w.issues).map((s) => s.id)).toEqual(['spec-tab'])
    expect(blockRecord(both, 'todo', w)).toEqual({ blockedBySpecId: 'spec-tab', blockedPrevStatus: 'todo' })
    expect(canStart(both, 'todo', { specs: [git, { ...tab, status: 'signed' as const }], issues: [both] }).ok).toBe(true)
  })

  it('ebeveyn bağlanınca git spec engel doğurmaz', () => {
    const parent = mkIssue({ id: 'p', key: 'SRI-9', specRef: git.id })
    const child = mkIssue({ id: 'c', key: 'SRI-10', status: 'todo' })
    expect(planSetParent(child, 'p', { specs: [git], issues: [parent, child] })).toEqual({ ok: true, block: null })
  })

  it('yeni sürüm bağlı işi engellemez; tabtab spec engeller', () => {
    const issues = [mkIssue({ specRef: git.id, status: 'doing' }), mkIssue({ id: 'd', key: 'SRI-2', specRef: git.id, status: 'done' })]
    const input = { body: '## Amaç\n\nYeni.', note: 'v2' }
    const r = planRevise(git, input, CEO, { specs: [git], issues, approvals: [] }, '2026-11-19T00:00:00Z')
    expect(r).toMatchObject({ ok: true, reblock: [], doneIssuesUnaffected: ['SRI-2'] })
    const t = planRevise({ ...git, signatureSource: 'tabtab' }, input, CEO, { specs: [git], issues, approvals: [] }, '2026-11-19T00:00:00Z')
    expect(t).toMatchObject({ ok: true, reblock: [{ id: 'sri-1', prev: 'doing' }] })
  })

  it('reddedilmiş spec işi durdurur ve engelli işi açtırmaz', () => {
    const t = mkIssue({ specRef: rejected.id, status: 'doing' })
    expect(canStart(t, 'review', { specs: [rejected], issues: [t] })).toMatchObject({ ok: false, sub: 'spec_unsigned' })
    const b = mkIssue({ specRef: rejected.id, status: 'blocked', blockedBySpecId: rejected.id, blockedPrevStatus: 'todo' })
    expect(canStart(b, 'backlog', { specs: [rejected], issues: [b] })).toMatchObject({ ok: false, sub: 'spec_unsigned' })
  })

  it('kaynağı belirtilmeyen spec tabtab sayılır', () => {
    const t = mkIssue({ specRef: 'spec-0001' })
    expect(canStart(t, 'todo', { specs: [mkSpec()], issues: [t] })).toMatchObject({ ok: false, sub: 'spec_unsigned' })
  })
})

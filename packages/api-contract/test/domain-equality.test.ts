import { describe, it, expectTypeOf } from 'vitest'
import type { z } from 'zod'
import type * as D from '../../domain/src/types.js'
import type * as C from '../src/index.js'

// T-5: z.infer ↔ packages/domain türleri. Bu dosya tip düzeyindedir (`npm run typecheck`);
// çalışma zamanında hiçbir şey doğrulamaz. Farklar §20.9'a göre açıkça yazılır.
type I<S extends z.ZodType> = z.infer<S>
type Sans<T, K extends PropertyKey> = Omit<T, K>

describe('domain tip eşitliği', () => {
  it('sabit kümeler birebir eşit', () => {
    expectTypeOf<I<typeof C.Visibility>>().toEqualTypeOf<D.Visibility>()
    expectTypeOf<I<typeof C.StateGroup>>().toEqualTypeOf<D.StateGroup>()
    expectTypeOf<I<typeof C.IssueStatus>>().toEqualTypeOf<D.IssueStatus>()
    expectTypeOf<I<typeof C.Priority>>().toEqualTypeOf<D.Priority>()
    expectTypeOf<I<typeof C.RelationType>>().toEqualTypeOf<D.RelationType>()
    expectTypeOf<I<typeof C.GateName>>().toEqualTypeOf<D.GateName>()
    expectTypeOf<I<typeof C.GateStatus>>().toEqualTypeOf<D.GateStatus>()
    expectTypeOf<I<typeof C.ApprovalType>>().toEqualTypeOf<D.ApprovalType>()
    expectTypeOf<I<typeof C.NotificationKind>>().toEqualTypeOf<D.NotificationKind>()
    expectTypeOf<I<typeof C.Scope>>().toEqualTypeOf<D.Scope>()
    expectTypeOf<I<typeof C.SpecStatus>>().toEqualTypeOf<D.Spec['status']>()
    expectTypeOf<I<typeof C.Lane>>().toEqualTypeOf<D.Spec['lane']>()
  })

  it('yaprak kayıtlar birebir eşit', () => {
    expectTypeOf<I<typeof C.IssueState>>().toEqualTypeOf<D.IssueState>()
    expectTypeOf<I<typeof C.Label>>().toEqualTypeOf<D.Label>()
    expectTypeOf<I<typeof C.QuestionOption>>().toEqualTypeOf<D.QuestionOption>()
    expectTypeOf<I<typeof C.QuestionAnswer>>().toEqualTypeOf<D.QuestionAnswer>()
    expectTypeOf<I<typeof C.DecisionOption>>().toEqualTypeOf<D.DecisionOption>()
    expectTypeOf<I<typeof C.SpecFinding>>().toEqualTypeOf<D.SpecFinding>()
    expectTypeOf<I<typeof C.Counters>>().toEqualTypeOf<D.Counts>()
    expectTypeOf<I<typeof C.Comment>>().toEqualTypeOf<D.Comment>()
    expectTypeOf<I<typeof C.IssueComment>>().toEqualTypeOf<D.IssueComment>()
    expectTypeOf<I<typeof C.IssueRelation>>().toEqualTypeOf<D.IssueRelation>()
    expectTypeOf<I<typeof C.IssueRef>>().toEqualTypeOf<D.IssueRef>()
    expectTypeOf<I<typeof C.IssueAttachment>>().toEqualTypeOf<D.IssueAttachment>()
    expectTypeOf<I<typeof C.IssueActivity>>().toEqualTypeOf<D.IssueActivity>()
    expectTypeOf<I<typeof C.ProjectLink>>().toEqualTypeOf<D.ProjectLink>()
    // WP-13 alanları domain'de isteğe bağlı (mock modunda yok); sözleşmede zorunlu (sunucu her zaman döndürür).
    type WP13 = 'channel' | 'recordType' | 'actions'
    expectTypeOf<Sans<I<typeof C.AppNotification>, WP13>>().toEqualTypeOf<Sans<D.AppNotification, WP13>>()
    expectTypeOf<I<typeof C.AppNotification>['channel']>().toEqualTypeOf<NonNullable<D.AppNotification['channel']>>()
    expectTypeOf<I<typeof C.AppNotification>['recordType']>().toEqualTypeOf<NonNullable<D.AppNotification['recordType']> | null>()
    expectTypeOf<I<typeof C.AppNotification>['actions']>().toEqualTypeOf<NonNullable<D.AppNotification['actions']>>()
  })

  // Yanıt kayıtları = domain - `links` + `rowVersion` (§20.9 C-30).
  it('yanıt kayıtları: domain - links + rowVersion', () => {
    expectTypeOf<Sans<I<typeof C.Phase>, 'rowVersion'>>().toEqualTypeOf<Sans<D.Phase, 'links'>>()
    expectTypeOf<Sans<I<typeof C.Issue>, 'rowVersion'>>().toEqualTypeOf<Sans<D.Issue, 'links'>>()
    expectTypeOf<Sans<I<typeof C.Decision>, 'rowVersion'>>().toEqualTypeOf<Sans<D.Decision, 'links'>>()
    expectTypeOf<Sans<I<typeof C.Approval>, 'rowVersion'>>().toEqualTypeOf<Sans<D.Approval, 'links'>>()
    expectTypeOf<Sans<I<typeof C.Expectation>, 'rowVersion'>>().toEqualTypeOf<Sans<D.Expectation, 'links'>>()
    expectTypeOf<Sans<I<typeof C.Goal>, 'rowVersion'>>().toEqualTypeOf<Sans<D.Goal, 'links'>>()
    expectTypeOf<Sans<I<typeof C.Requirement>, 'rowVersion'>>().toEqualTypeOf<Sans<D.Requirement, 'links'>>()
    expectTypeOf<Sans<I<typeof C.Risk>, 'rowVersion'>>().toEqualTypeOf<Sans<D.Risk, 'links'>>()
    expectTypeOf<Sans<I<typeof C.Delivery>, 'rowVersion'>>().toEqualTypeOf<Sans<D.Delivery, 'links'>>()
    // Haftalık özet alanları: sözleşmede hep dolu, domain'de (mock) isteğe bağlı — bilinçli fark.
    expectTypeOf<Sans<I<typeof C.Report>, 'rowVersion' | 'kind' | 'period'>>().toEqualTypeOf<Sans<D.Report, 'links' | 'kind' | 'period'>>()
    expectTypeOf<I<typeof C.Report>['kind']>().toEqualTypeOf<NonNullable<D.Report['kind']>>()
    expectTypeOf<I<typeof C.Report>['period']>().toEqualTypeOf<NonNullable<D.Report['period']> | null>()
    expectTypeOf<I<typeof C.Issue>['status']>().toEqualTypeOf<D.IssueStatus>()
    expectTypeOf<I<typeof C.Issue>['stateId']>().toEqualTypeOf<string>()
    // Ölçüt çalışıyor mu: gerçekten farklı tipler eşit sayılmamalı.
    expectTypeOf<I<typeof C.Project>['status']>().not.toEqualTypeOf<D.Project['status']>()
    expectTypeOf<I<typeof C.Issue>>().not.toEqualTypeOf<D.Issue>()
  })

  // §20.9 C-20: durum kümeleri spec'te sunucu modeline göre; domain mock'tan farklı olanlar.
  it('bilinçli farklar (§20.9 C-20)', () => {
    expectTypeOf<Sans<I<typeof C.Project>, 'rowVersion' | 'status' | 'archivedAt'>>().toEqualTypeOf<Sans<D.Project, 'links' | 'status'>>()
    expectTypeOf<I<typeof C.Project>['status']>().toEqualTypeOf<'active' | 'paused' | 'done' | 'archived'>()

    expectTypeOf<Sans<I<typeof C.Cycle>, 'rowVersion' | 'status'>>().toEqualTypeOf<Sans<D.Cycle, 'status'>>()
    expectTypeOf<I<typeof C.Cycle>['status']>().toEqualTypeOf<'planned' | 'active' | 'done'>()

    expectTypeOf<Sans<I<typeof C.Module>, 'rowVersion' | 'status'>>().toEqualTypeOf<Sans<D.Module, 'status'>>()
    expectTypeOf<I<typeof C.Module>['status']>().toEqualTypeOf<'planned' | 'active' | 'paused' | 'done'>()

    expectTypeOf<Sans<I<typeof C.Question>, 'rowVersion' | 'status'>>().toEqualTypeOf<Sans<D.Question, 'links' | 'status'>>()
    expectTypeOf<I<typeof C.Question>['status']>().toEqualTypeOf<'open' | 'clarification_requested' | 'answered' | 'withdrawn' | 'converted'>()
    // Domain durumu = API durumu, `converted` -> `decided` (web: QUESTION_STATUS_FROM_API).
    expectTypeOf<D.Question['status']>().toEqualTypeOf<Exclude<I<typeof C.Question>['status'], 'converted'> | 'decided'>()
  })

  // §20.9: spec `version` -> `versionN` + `versionLabel`; imza `version` -> `versionN` + doğrulama alanları.
  it('Spec farkları', () => {
    type Keys = 'rowVersion' | 'versionN' | 'versionLabel' | 'bodyHash' | 'versions' | 'signature' | 'signatureHistory' | 'signatureSource' // spec-0046: yalnız yanıtta
    type DKeys = 'links' | 'version' | 'versions' | 'signature' | 'signatureHistory'
    expectTypeOf<Sans<I<typeof C.Spec>, Keys>>().toEqualTypeOf<Sans<D.Spec, DKeys>>()
    expectTypeOf<I<typeof C.Spec>['versionN']>().toEqualTypeOf<number>()
    expectTypeOf<I<typeof C.Spec>['versionLabel']>().toEqualTypeOf<string>()
    expectTypeOf<I<typeof C.Spec>['versions'][number]>().toEqualTypeOf<{ n: number; label: string; at: string; summary: string }>()
    expectTypeOf<Sans<I<typeof C.SpecSignatureView>, 'versionN' | 'signatureValid' | 'credentialRevoked' | 'imported' | 'importedFrom'>>().toEqualTypeOf<Sans<D.SpecSignature, 'version'>>()
    expectTypeOf<Sans<I<typeof C.RevokedSignatureView>, 'versionN' | 'signatureValid' | 'credentialRevoked' | 'imported' | 'importedFrom'>>().toEqualTypeOf<Sans<D.RevokedSignature, 'version'>>()
  })
})

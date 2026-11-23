import { describe, expect, it } from 'vitest'
import {
  AnswerQuestionInput, CreateIssueInput, CreateProjectInput, CreateTokenRequest, GateResultInput, IssuePatch, ListIssuesQuery, MoveIssueInput,
  ReviseSpecInput, ProjectCode, RejectSpecInput, DecideApprovalInput, CreateApprovalInput, LIMITS, formatEtag, parseEtag, IfMatchHeader,
} from '../src/index.js'

const ID = '01J9Z3K8M6Q4W2T7V5X1B0C8DE'
const ID2 = '01J9Z3K8M6Q4W2T7V5X1B0C8DF'
const assertion = { id: 'AAAA', rawId: 'AAAA', type: 'public-key', response: { clientDataJSON: 'AAAA', authenticatorData: 'AAAA', signature: 'AAAA' } }

describe('metin sınırları (§8.1)', () => {
  it('title 1..200, trim', () => {
    const base = { projectId: ID }
    expect(CreateIssueInput.safeParse({ ...base, title: '  ' }).success).toBe(false)
    expect(CreateIssueInput.safeParse({ ...base, title: 'a'.repeat(200) }).success).toBe(true)
    expect(CreateIssueInput.safeParse({ ...base, title: 'a'.repeat(201) }).success).toBe(false)
  })
  it('body ≤ 20000; spec body ≤ 200000; reason ≤ 2000', () => {
    expect(CreateIssueInput.safeParse({ projectId: ID, title: 't', body: 'x'.repeat(LIMITS.body + 1) }).success).toBe(false)
    expect(ReviseSpecInput.safeParse({ body: 'x'.repeat(200_000), note: 'n' }).success).toBe(true)
    expect(ReviseSpecInput.safeParse({ body: 'x'.repeat(200_001), note: 'n' }).success).toBe(false)
    expect(ReviseSpecInput.safeParse({ body: 'x', note: 'n'.repeat(2001) }).success).toBe(false)
    expect(ReviseSpecInput.safeParse({ body: '', note: 'n' }).success).toBe(false)
  })
  it('nesneler strict', () => {
    expect(CreateIssueInput.safeParse({ projectId: ID, title: 't', extra: 1 }).success).toBe(false)
    expect(RejectSpecInput.safeParse({ reason: 'r', confirm: true, x: 1 }).success).toBe(false)
  })
})

describe('kurallı istekler', () => {
  it('proje kodu ^[A-Z]{2,5}$', () => {
    expect(ProjectCode.safeParse('SR').success).toBe(true)
    expect(ProjectCode.safeParse('S').success).toBe(false)
    expect(ProjectCode.safeParse('sr').success).toBe(false)
    expect(ProjectCode.safeParse('ABCDEF').success).toBe(false)
  })
  it('proje: hedef tarih başlangıçtan önce olamaz', () => {
    const ok = { code: 'SR', title: 'p', startDate: '2026-01-01', targetDate: '2026-02-01' }
    expect(CreateProjectInput.safeParse(ok).success).toBe(true)
    expect(CreateProjectInput.safeParse({ ...ok, targetDate: '2025-12-31' }).success).toBe(false)
    expect(CreateProjectInput.safeParse({ ...ok, startDate: '2026-13-01' }).success).toBe(false)
  })
  it('IssuePatch durum taşımaz (status yok), boş yama olmaz', () => {
    expect(IssuePatch.safeParse({ status: 'done' }).success).toBe(false)
    expect(IssuePatch.safeParse({}).success).toBe(false)
    expect(IssuePatch.safeParse({ stateId: 'x-todo', priority: 'high' }).success).toBe(true)
  })
  it('MoveIssueInput: status ya da stateId', () => {
    expect(MoveIssueInput.safeParse({ status: 'doing' }).success).toBe(true)
    expect(MoveIssueInput.safeParse({ stateId: 'p-doing' }).success).toBe(true)
    expect(MoveIssueInput.safeParse({ status: 'x' }).success).toBe(false)
    expect(MoveIssueInput.safeParse({ status: 'doing', stateId: 'p' }).success).toBe(false)
  })
  it('cevap: optionId ya da custom, ikisi birden olmaz', () => {
    expect(AnswerQuestionInput.safeParse({ optionId: 'o1' }).success).toBe(true)
    expect(AnswerQuestionInput.safeParse({ custom: 'şöyle olsun', comment: 'c' }).success).toBe(true)
    expect(AnswerQuestionInput.safeParse({}).success).toBe(false)
    expect(AnswerQuestionInput.safeParse({ optionId: 'o', custom: 'c' }).success).toBe(false)
  })
  it('kapı sonucu: passed bulgu taşımaz, failed bulgu ister (K-7)', () => {
    expect(GateResultInput.safeParse({ status: 'passed' }).success).toBe(true)
    expect(GateResultInput.safeParse({ status: 'passed', findings: [{ severity: 'low', text: 'x' }] }).success).toBe(false)
    expect(GateResultInput.safeParse({ status: 'failed' }).success).toBe(false)
    expect(GateResultInput.safeParse({ status: 'failed', findings: [{ severity: 'high', text: 'x' }] }).success).toBe(true)
  })
  it('token: ttlDays ≤ 365, kapsam kümesi kapalı', () => {
    const ok = { scopes: ['read', 'gate:appsec'], projects: '*', ttlDays: 365, assertion, nonce: 'a'.repeat(22) }
    expect(CreateTokenRequest.safeParse(ok).success).toBe(true)
    expect(CreateTokenRequest.safeParse({ ...ok, ttlDays: 366 }).success).toBe(false)
    expect(CreateTokenRequest.safeParse({ ...ok, scopes: ['admin'] }).success).toBe(false)
    expect(CreateTokenRequest.safeParse({ ...ok, scopes: [] }).success).toBe(false)
  })
  it('onay: imza türü elle açılamaz; ret notu zorunlu', () => {
    const a = { projectId: ID, type: 'push', action: 'a', impact: 'i', reversible: true, evidence: [] }
    expect(CreateApprovalInput.safeParse(a).success).toBe(true)
    expect(CreateApprovalInput.safeParse({ ...a, type: 'imza' }).success).toBe(false)
    const d = { decision: 'rejected', nonce: 'a'.repeat(22), assertion }
    expect(DecideApprovalInput.safeParse(d).success).toBe(false)
    expect(DecideApprovalInput.safeParse({ ...d, note: 'neden' }).success).toBe(true)
    expect(DecideApprovalInput.safeParse({ ...d, decision: 'approved' }).success).toBe(true)
  })
})

describe('sorgu: ?project ?sort ?f.*', () => {
  it('issues sorgusu ayrıştırılır', () => {
    const q = ListIssuesQuery.parse({ project: 'SR,IA', 'f.status': 'todo,doing', 'f.assignee': 'ceo', sort: 'updated:desc,priority:asc', limit: '10', archived: 'true' })
    expect(q.project).toEqual(['SR', 'IA'])
    expect(q['f.status']).toEqual(['todo', 'doing'])
    expect(q.sort).toEqual([{ key: 'updated', dir: 'desc' }, { key: 'priority', dir: 'asc' }])
    expect(q.limit).toBe(10)
    expect(q.archived).toBe(true)
  })
  it('geçersiz durum, sıralama alanı, bilinmeyen anahtar reddedilir', () => {
    expect(ListIssuesQuery.safeParse({ 'f.status': 'nope' }).success).toBe(false)
    expect(ListIssuesQuery.safeParse({ sort: 'title:asc' }).success).toBe(false)
    expect(ListIssuesQuery.safeParse({ 'f.nope': 'x' }).success).toBe(false)
  })
})

describe('ETag', () => {
  it('W/"<id>:<rowVersion>" gidiş-dönüş', () => {
    const e = formatEtag(ID, 3)
    expect(e).toBe(`W/"${ID}:3"`)
    expect(parseEtag(e)).toEqual({ id: ID, rowVersion: 3 })
    expect(parseEtag('"x"')).toBeNull()
    expect(IfMatchHeader.safeParse({ 'if-match': formatEtag(ID2, 0) }).success).toBe(true)
    expect(IfMatchHeader.safeParse({ 'if-match': '*' }).success).toBe(false)
  })
})

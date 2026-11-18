import { mockAgent } from './principal'
import { beforeEach, describe, expect, it } from 'vitest'
import { canStart } from '@tabtab/domain'
import { useStore } from './store'
import { useFlagStore } from '../ui/flags'
import { isVisible } from './selectors'
import type { Principal, Spec } from '@tabtab/domain'

const st = () => useStore.getState()
const spec = (id: string) => st().specs.find((x) => x.id === id)!
const issue = (id: string) => st().issues.find((x) => x.id === id)!
const AGENT: Principal = mockAgent('business-analyst')
const patchSpec = (id: string, patch: Partial<Spec>) => useStore.setState((s) => ({ specs: s.specs.map((x) => (x.id === id ? { ...x, ...patch } : x)) }))
const denied = () => st().audit.filter((a) => a.result === 'reddedildi')

beforeEach(() => {
  st().resetMock()
  useFlagStore.setState({ flags: [], ringTick: 0 })
})

describe('F-1: imzasız spec kapısı, her durumdan', () => {
  const mkBacklog = (as?: Principal) => st().createIssue({ projectId: 'sr', title: 'Bağlı iş', status: 'backlog', specRef: 'spec-0004' }, as)!

  it('backlog işi todo/doing/review/done olamaz; backlog, blocked, canceled serbest', () => {
    const t = mkBacklog()
    expect(t.status).toBe('backlog')
    for (const to of ['todo', 'doing', 'review', 'done']) expect(st().moveIssue(t.id, to)).toBe(false)
    expect(st().updateIssue(t.id, { status: 'doing' })).toBe(false)
    expect(st().updateIssue(t.id, { stateId: 'sr-todo' })).toBe(false)
    expect(st().bulkUpdate([t.id], { status: 'review' })).toBe(0)
    expect(issue(t.id).status).toBe('backlog')
    expect(st().moveIssue(t.id, 'blocked')).toBe(true)
    expect(st().moveIssue(t.id, 'canceled')).toBe(true)
  })

  it('ajan da aşamaz; imzadan sonra serbest kalır', () => {
    const t = mkBacklog(AGENT)
    expect(st().moveIssue(t.id, 'doing', AGENT)).toBe(false)
    expect(st().updateIssue(t.id, { status: 'done' }, AGENT)).toBe(false)
    patchSpec('spec-0004', { status: 'awaiting_signature' })
    expect(st().signSpec('spec-0004').ok).toBe(true)
    expect(st().moveIssue(t.id, 'doing', AGENT)).toBe(true)
  })

  it('createIssue başlangıç durumunu kontrol eder (todo/doing/review/done -> blocked); refs ile bağ da sayılır', () => {
    for (const status of ['todo', 'doing', 'review', 'done'] as const) {
      expect(st().createIssue({ projectId: 'sr', title: status, status, specRef: 'spec-0004' })!.status).toBe('blocked')
    }
    expect(st().createIssue({ projectId: 'sr', title: 'ref', status: 'doing', refs: [{ kind: 'spec', id: 'spec-0004', label: 'spec-0004' }] })!.status).toBe('blocked')
    expect(st().createIssue({ projectId: 'sr', title: 'imzalı', status: 'doing', specRef: 'spec-0003' })!.status).toBe('doing')
  })

  it('canStart tek kural: bağsız iş ve başlangıç dışı hedefler serbest', () => {
    const t = mkBacklog()
    expect(canStart(t, 'doing', st())).toMatchObject({ ok: false, code: 'rule_violation', sub: 'spec_unsigned' })
    expect(canStart(t, 'backlog', st()).ok).toBe(true)
    expect(canStart(t, undefined, st()).ok).toBe(true)
    expect(canStart(issue('ian-15'), 'doing', st()).ok).toBe(true)
  })

  it('reviseSpec backlog ve todo işlerini de engeller', () => {
    const b = st().createIssue({ projectId: 'sr', title: 'b', status: 'backlog', specRef: 'spec-0003' })!
    const td = st().createIssue({ projectId: 'sr', title: 't', status: 'todo', specRef: 'spec-0003' })!
    expect(st().reviseSpec('spec-0003', `${spec('spec-0003').body}\nek`, 'ek')).toBe(true)
    expect(issue(b.id).status).toBe('blocked')
    expect(issue(td.id).status).toBe('blocked')
  })
})

describe('F-2: kapılar revizyonda sıfırlanır, passGate', () => {
  it('reviseSpec kapıları pending yapar (na kalır) ve review olur; passGate sırayla awaiting_signature yapar', () => {
    patchSpec('spec-0004', { gates: [{ name: 'spec-critic', status: 'passed' }, { name: 'appsec', status: 'passed' }, { name: 'architecture-board', status: 'na' }], findings: [] })
    expect(st().reviseSpec('spec-0004', `${spec('spec-0004').body}\nyeni`, 'yeni')).toBe(true)
    expect(spec('spec-0004').status).toBe('review')
    expect(spec('spec-0004').gates.map((g) => g.status)).toEqual(['pending', 'pending', 'na'])
    expect(st().signSpec('spec-0004').ok).toBe(false)
    expect(st().passGate('spec-0004', 'spec-critic', 'passed', [], mockAgent('spec-critic'))).toBe(true)
    expect(spec('spec-0004').status).toBe('review')
    expect(st().passGate('spec-0004', 'appsec', 'passed', [], mockAgent('appsec'))).toBe(true)
    expect(spec('spec-0004').status).toBe('awaiting_signature')
    expect(st().signSpec('spec-0004').ok).toBe(true)
  })

  it('ajan yalnız kendi kapısını işler; na kapı, geçti+bulgu, bulgusuz ret, yanlış aşama reddedilir', () => {
    patchSpec('spec-0005', { status: 'review', gates: [{ name: 'spec-critic', status: 'pending' }, { name: 'appsec', status: 'pending' }, { name: 'architecture-board', status: 'na' }] })
    expect(st().passGate('spec-0005', 'appsec', 'passed', [], AGENT)).toBe(false)
    expect(st().passGate('spec-0005', 'architecture-board', 'passed')).toBe(false)
    expect(st().passGate('spec-0005', 'appsec', 'passed', [{ severity: 'low', text: 'x' }])).toBe(false)
    expect(st().passGate('spec-0005', 'appsec', 'failed')).toBe(false)
    expect(st().passGate('spec-0005', 'appsec', 'failed', [{ severity: 'high', text: 'Gizli değer açıkta' }], mockAgent('appsec'))).toBe(true)
    expect(spec('spec-0005').findings.some((f) => f.open && f.gate === 'appsec')).toBe(true)
    expect(st().passGate('spec-0005', 'spec-critic', 'passed')).toBe(true)
    expect(spec('spec-0005').status).toBe('review') // appsec failed, açık bulgu
    expect(st().passGate('spec-0005', 'appsec', 'passed')).toBe(true) // yeniden görüşüp kapattı
    expect(spec('spec-0005').status).toBe('awaiting_signature')
    patchSpec('spec-0005', { status: 'signed' })
    expect(st().passGate('spec-0005', 'appsec', 'passed')).toBe(false)
    expect(denied().length).toBeGreaterThanOrEqual(5)
  })
})

describe('F-3: bildirim görünürlüğü', () => {
  it('her bildirimin visibility alanı var; iç bildirimler müşteriye görünmez', () => {
    expect(st().notifications.every((n) => n.visibility === 'customer' || n.visibility === 'internal')).toBe(true)
    const vis = st().notifications.filter((n) => isVisible(n, { customerView: true }))
    expect(vis.length).toBeGreaterThan(0)
    expect(vis.every((n) => n.visibility === 'customer')).toBe(true)
    expect(st().notifications.some((n) => n.title.startsWith('S-14'))).toBe(true)
    expect(vis.some((n) => n.kind === 'soru' || n.kind === 'onay')).toBe(false)
    st().answerQuestion('s-14', { optionId: 'a' })
    expect(st().notifications[0].visibility).toBe('internal')
  })
})

describe('F-4/F-6: imza onayı ret ve kenar durumları', () => {
  it('imza onayı reddi spec\'i changes_requested yapar; rejectSpec kalıcı ve ayrıdır', () => {
    expect(st().decideApproval('ap-5', 'rejected', 'Kapsam geniş')).toBe(true)
    expect(spec('spec-0004').status).toBe('changes_requested')
    expect(st().approvals.find((a) => a.id === 'ap-5')).toMatchObject({ status: 'rejected', decision: { note: 'Kapsam geniş' } })
    expect(st().rejectSpec('spec-0005', '')).toBe(false)
    expect(st().rejectSpec('spec-0005', 'Vazgeçildi')).toBe(true)
    expect(spec('spec-0005').status).toBe('rejected')
    expect(st().rejectSpec('spec-0005', 'tekrar')).toBe(false)
  })

  it('spec zaten imzalı ya da reddedilmişse bekleyen imza onayı genel yola düşmez', () => {
    patchSpec('spec-0004', { status: 'signed' })
    expect(st().decideApproval('ap-5', 'approved')).toBe(false)
    expect(st().decideApproval('ap-5', 'rejected', 'x')).toBe(false)
    patchSpec('spec-0004', { status: 'rejected' })
    expect(st().decideApproval('ap-5', 'approved')).toBe(false)
    expect(st().decideApproval('ap-5', 'rejected', 'x')).toBe(false)
    expect(st().approvals.find((a) => a.id === 'ap-5')?.status).toBe('pending')
    expect(denied().length).toBeGreaterThanOrEqual(4)
  })

  it('spec kaydı olmayan imza onayı da reddedilir', () => {
    useStore.setState((s) => ({ approvals: s.approvals.map((a) => (a.id === 'ap-5' ? { ...a, specId: 'yok' } : a)) }))
    expect(st().decideApproval('ap-5', 'rejected', 'x')).toBe(false)
    expect(st().decideApproval('ap-5', 'approved')).toBe(false)
  })
})

describe('F-5: create* guard ve doğrulama', () => {
  it('boş başlık, olmayan proje, olmayan spec, bilinmeyen durum: null + denetim; anahtar TSK üretilmez', () => {
    const n = st().issues.length
    expect(st().createIssue({ projectId: 'sr', title: '   ' })).toBeNull()
    expect(st().createIssue({ projectId: 'yok', title: 'x' })).toBeNull()
    expect(st().createIssue({ projectId: 'sr', title: 'x', specRef: 'yok' })).toBeNull()
    expect(st().createIssue({ projectId: 'sr', title: 'x', status: 'uydurma' as never })).toBeNull()
    expect(st().issues).toHaveLength(n)
    expect(denied()).toHaveLength(4)
    expect(st().issues.some((t) => t.key.startsWith('TSK'))).toBe(false)
  })

  it('diğer create* eylemleri de doğrular; ajan yetkisiz create* yapamaz', () => {
    expect(st().createQuestion({ projectId: 'sr', title: ' ' })).toBeNull()
    expect(st().createQuestion({ projectId: 'yok', title: 'x' })).toBeNull()
    expect(st().createTask({ projectId: 'yok', title: 'x' })).toBeNull()
    expect(st().createDoc({ projectId: 'sr', title: '' })).toBeNull()
    expect(st().createCycle({ projectId: 'sr', name: '', start: '2030-01-01', end: '2030-01-02' })).toBeNull()
    expect(st().createCycle({ projectId: 'sr', name: 'c', start: '2030-02-01', end: '2030-01-01' })).toBeNull()
    expect(st().createModule({ projectId: 'sr', name: 'm', start: 'yarın', end: '2030-01-01' })).toBeNull()
    expect(st().createLabel({ projectId: 'sr', name: 'l', color: ' ' })).toBeNull()
    expect(st().createLabel({ projectId: 'sr', name: 'l', color: '#fff' })).not.toBeNull()
    expect(st().createIssue({ projectId: 'sr', title: 'a' }, mockAgent('x'))).not.toBeNull() // createIssue ajan listesinde
  })
})

describe('#12: git eylemleri', () => {
  const repo = () => st().repositories.find((r) => r.kind === 'project' && r.projectId === 'sr')!

  it('addRepository: yalnız CEO, proje deposu, geçerli adres, yinelenen yok', () => {
    expect(st().addRepository({ projectId: 'sr', url: 'https://git.example/yeni' }, AGENT)).toBeNull()
    expect(st().addRepository({ projectId: 'sr', url: 'ftp://x' })).toBeNull()
    expect(st().addRepository({ projectId: 'yok', url: 'https://git.example/y' })).toBeNull()
    expect(st().addRepository({ projectId: 'sr', url: repo().url })).toBeNull()
    const r = st().addRepository({ projectId: 'sr', url: 'https://git.example/yeni' })!
    expect(r).toMatchObject({ kind: 'project', projectId: 'sr' })
    expect(st().repositories.filter((x) => x.kind === 'product')).toHaveLength(1)
  })

  it('ürün deposu yalnız CEO ve setProductRepository ile değişir', () => {
    const before = st().repositories.find((r) => r.kind === 'product')!.url
    expect(st().setProductRepository('https://git.example/urun', AGENT)).toBe(false)
    expect(st().setProductRepository('nope')).toBe(false)
    expect(st().repositories.find((r) => r.kind === 'product')!.url).toBe(before)
    expect(st().setProductRepository('https://git.example/urun')).toBe(true)
    expect(st().repositories.find((r) => r.kind === 'product')!.url).toBe('https://git.example/urun')
  })

  it('linkPullRequest ve setCiStatus: ajan yapabilir; geçersiz hedefler reddedilir', () => {
    const pr = st().pullRequests.find((p) => p.repoId === repo().id)!
    const key = issue('sri-45').key
    expect(st().linkPullRequest(key, repo().id, pr.number, AGENT)).toBe(true)
    expect(st().pullRequests.find((p) => p.repoId === pr.repoId && p.number === pr.number)!.issueKeys).toContain(key)
    expect(st().linkPullRequest(key, repo().id, pr.number)).toBe(false) // zaten bağlı
    expect(st().linkPullRequest('YOK-1', repo().id, pr.number)).toBe(false)
    expect(st().linkPullRequest(key, repo().id, 99999)).toBe(false)
    expect(st().linkPullRequest(issue('ttb-1').key, repo().id, pr.number)).toBe(false) // başka projenin işi
    const next = pr.ciStatus === 'passed' ? 'failed' : 'passed'
    expect(st().setCiStatus(repo().id, pr.number, next, AGENT)).toBe(true)
    expect(st().pullRequests.find((p) => p.repoId === pr.repoId && p.number === pr.number)!.ciStatus).toBe(next)
    expect(st().setCiStatus(repo().id, pr.number, 'uydurma' as never)).toBe(false)
    expect(st().setCiStatus(repo().id, 99999, 'passed')).toBe(false)
  })
})

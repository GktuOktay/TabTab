import { mockAgent } from './principal'
import { beforeEach, describe, expect, it } from 'vitest'
import { useStore, AGENT_ACTIONS } from './store'
import { useFlagStore } from '../ui/flags'
import { hashBody } from './hash'
import { computeCounts, isVisible, visibleRecords } from './selectors'
import { selectCountsFor } from './test-helpers'
import { changedBlocks } from '../features/specs/mocks'
import type { Principal, Spec } from '@tabtab/domain'

const st = () => useStore.getState()
const spec = (id: string) => st().specs.find((x) => x.id === id)!
const issue = (id: string) => st().issues.find((x) => x.id === id)!
const AGENT: Principal = mockAgent('business-analyst')
const lastAudit = () => st().audit.at(-1)!
const patchSpec = (id: string, patch: Partial<Spec>) => useStore.setState((s) => ({ specs: s.specs.map((x) => (x.id === id ? { ...x, ...patch } : x)) }))
const errorFlags = () => useFlagStore.getState().flags.filter((f) => f.channel === 'hata')

beforeEach(() => {
  st().resetMock()
  useFlagStore.setState({ flags: [], ringTick: 0 })
})

describe('1. signSpec ön koşulları', () => {
  it('taslak, kapısı geçmemiş, açık bulgulu ve değişiklik istenmiş spec imzalanamaz', () => {
    patchSpec('spec-0004', { status: 'draft' })
    expect(st().signSpec('spec-0004')).toMatchObject({ ok: false })
    expect(spec('spec-0004').status).toBe('draft')

    patchSpec('spec-0004', { status: 'awaiting_signature', gates: spec('spec-0004').gates.map((g, i) => (i === 0 ? { ...g, status: 'pending' as const } : g)) })
    expect(st().signSpec('spec-0004')).toMatchObject({ ok: false, reason: expect.stringContaining('kapılar') })

    patchSpec('spec-0004', { gates: spec('spec-0004').gates.map((g) => ({ ...g, status: 'passed' as const })), findings: [{ id: 'fx', gate: 'appsec', severity: 'low', text: 'x', open: true }] })
    expect(st().signSpec('spec-0004')).toMatchObject({ ok: false, reason: expect.stringContaining('açık bulgu') })

    patchSpec('spec-0004', { findings: [], status: 'changes_requested' })
    expect(st().signSpec('spec-0004').ok).toBe(false)
    expect(spec('spec-0004').signature).toBeNull()
    expect(st().approvals.find((a) => a.id === 'ap-5')?.status).toBe('pending')
  })

  it('ret hata flag\'i ve "reddedildi" denetim kaydı üretir', () => {
    patchSpec('spec-0004', { status: 'draft' })
    st().signSpec('spec-0004')
    expect(errorFlags()).toHaveLength(1)
    expect(lastAudit()).toMatchObject({ action: 'signSpec', recordId: 'spec-0004', result: 'reddedildi', actor: 'ceo' })
  })

  it('koşullar tamamsa imzalar; dönüş değeri açılan işleri verir ve imza özeti taşır', () => {
    patchSpec('spec-0004', { status: 'awaiting_signature' })
    useStore.setState((s) => ({ issues: s.issues.map((t) => (t.id === 'sri-44' || t.id === 'sri-45' ? { ...t, status: 'blocked' as const, stateId: `${t.projectId}-blocked`, blockedBySpecId: 'spec-0004', blockedPrevStatus: 'todo' as const } : t)) }))
    const res = st().signSpec('spec-0004')
    expect(res).toEqual({ ok: true, unblocked: ['sri-44', 'sri-45'] })
    expect(spec('spec-0004').signature).toMatchObject({ by: 'ceo', version: '1.2', bodyHash: hashBody(spec('spec-0004').body), body: spec('spec-0004').body })
    expect(issue('sri-43').status).toBe('doing') // devam eden iş sayılmaz (flag sayısı store ile uyumlu)
    expect(lastAudit()).toMatchObject({ action: 'signSpec', result: 'başarılı' })
    // ikinci imza reddedilir
    expect(st().signSpec('spec-0004').ok).toBe(false)
  })
})

describe('2. imzasız spec\'e bağlı iş Engelli durumundan çıkamaz', () => {
  beforeEach(() => patchSpec('spec-0003', { status: 'awaiting_signature', signature: null }))

  it('moveIssue, updateIssue ve bulkUpdate reddedilir; Beklenen kapanmaz', () => {
    expect(issue('sri-51').status).toBe('blocked')
    expect(st().expectations.find((e) => e.id === 'b-2')?.status).toBe('open')
    expect(st().moveIssue('sri-51', 'todo')).toBe(false)
    expect(st().moveIssue('sri-51', 'doing')).toBe(false)
    expect(st().updateIssue('sri-51', { status: 'done' })).toBe(false)
    expect(st().updateIssue('sri-51', { stateId: 'sr-doing' })).toBe(false)
    expect(st().bulkUpdate(['sri-51', 'sri-48'], { status: 'review' })).toBeLessThanOrEqual(1)
    expect(issue('sri-51').status).toBe('blocked')
    expect(st().expectations.find((e) => e.id === 'b-2')?.status).toBe('open')
    expect(st().audit.filter((a) => a.result === 'reddedildi' && a.recordId === 'sri-51').length).toBeGreaterThanOrEqual(4)
    // başka alanlar serbest
    expect(st().updateIssue('sri-51', { estimate: 99 })).toBe(true)
  })

  it('imza sonrası aynı iş serbest kalır', () => {
    st().signSpec('spec-0003')
    expect(issue('sri-51').status).toBe('todo')
    expect(st().moveIssue('sri-51', 'doing')).toBe(true)
  })

  it('iki spec\'e bağlı iş, diğeri imzasızken açılmaz', () => {
    useStore.setState((s) => ({ issues: s.issues.map((t) => (t.id === 'sri-51' ? { ...t, specRef: 'spec-0004' } : t)) }))
    st().signSpec('spec-0003')
    expect(issue('sri-51').status).toBe('blocked')
  })
})

describe('3. reviseSpec', () => {
  it('sürüm artar, imza geçmişe düşer, işler yeniden engellenir, onay yeniden açılır', () => {
    const before = spec('spec-0003')
    expect(before.signature).not.toBeNull()
    useStore.setState((s) => ({ issues: s.issues.map((t) => (t.id === 'sri-46' ? { ...t, status: 'doing' as const, stateId: 'sr-doing' } : t)) }))
    expect(st().approvals.find((a) => a.id === 'ap-1')?.status).toBe('approved')
    const pendingBefore = selectCountsFor(st()).approvals
    expect(st().reviseSpec('spec-0003', `${before.body}\n4. AS-10: yeni`, 'AS-10 eklendi')).toBe(true)
    const sp = spec('spec-0003')
    expect(sp.version).toBe('1.1')
    expect(sp.signature).toBeNull()
    expect(sp.status).toBe('review') // F-2: kapılar sıfırlandı, yeni metni görmediler
    expect(sp.gates.filter((g) => g.status !== 'na').every((g) => g.status === 'pending')).toBe(true)
    expect(sp.signatureHistory).toHaveLength(1)
    expect(sp.signatureHistory[0]).toMatchObject({ version: '1.0', reason: 'AS-10 eklendi', bodyHash: before.signature!.bodyHash })
    expect(sp.versions[0]).toMatchObject({ version: '1.1', summary: 'AS-10 eklendi' })
    expect(issue('sri-46').status).toBe('blocked')
    // §20.1: ap-1 imza onayıydı ve onaylıydı; revizyonda kapılar sıfırlandığı için yeni onay kapılar geçince açılır (eski: hemen yeniden açılırdı).
    expect(st().approvals.find((a) => a.id === 'ap-1')).toMatchObject({ status: 'approved' })
    expect(selectCountsFor(st()).approvals).toBe(pendingBefore)
    expect(issue('sri-46')).toMatchObject({ blockedBySpecId: 'spec-0003', blockedPrevStatus: 'doing' })
    expect(lastAudit()).toMatchObject({ action: 'reviseSpec', result: 'başarılı' })
  })

  it('bodyHash gövdeden türer; değişen paragraf store\'daki imzalı sürümle karşılaştırılır', () => {
    expect(hashBody('a')).toBe(hashBody('a'))
    expect(hashBody('a')).not.toBe(hashBody('b'))
    const sp = spec('spec-0003')
    expect(sp.signature!.bodyHash).not.toBe(hashBody(sp.body)) // tohumda imzadan sonra değişmiş paragraf var
    expect([...changedBlocks(sp.signature!.body, sp.body)].length).toBeGreaterThan(0)
    expect([...changedBlocks(spec('spec-0002').signature!.body, spec('spec-0002').body)]).toEqual([])
  })

  it('imzasız spec için onay yoksa yenisi açılır; boş metin, not ya da aynı metin reddedilir', () => {
    expect(st().reviseSpec('spec-0005', '', 'x')).toBe(false)
    expect(st().reviseSpec('spec-0005', 'yeni', '  ')).toBe(false)
    expect(st().reviseSpec('spec-0005', spec('spec-0005').body, 'x')).toBe(false)
    expect(st().reviseSpec('spec-0005', 'Yeni metin', 'Yeniden yazıldı')).toBe(true)
    expect(spec('spec-0005').version).toBe('0.4')
    expect(spec('spec-0005').status).toBe('review') // kapılar bekliyor
    // §20.1: onay yalnız awaiting_signature'a girişte açılır; kapılar bekliyorken yok (eski: hemen açılırdı).
    expect(st().approvals.some((a) => a.specId === 'spec-0005' && a.status === 'pending' && a.type === 'imza')).toBe(false)
    st().passGate('spec-0005', 'spec-critic', 'passed', [], mockAgent('spec-critic'))
    st().passGate('spec-0005', 'appsec', 'passed', [], mockAgent('appsec'))
    expect(spec('spec-0005').status).toBe('awaiting_signature')
    expect(st().approvals.filter((a) => a.specId === 'spec-0005' && a.status === 'pending' && a.type === 'imza')).toHaveLength(1)
  })
})

describe('4. Principal: ajan sınırı', () => {
  it('ajan imzalayamaz, onaylayamaz, cevaplayamaz, karar kabul/yerini alma ve silme yapamaz', () => {
    patchSpec('spec-0004', { status: 'awaiting_signature' })
    expect(st().signSpec('spec-0004', AGENT)).toMatchObject({ ok: false })
    expect(spec('spec-0004').status).toBe('awaiting_signature')
    expect(st().decideApproval('ap-4', 'approved', '', AGENT)).toBe(false)
    expect(st().approvals.find((a) => a.id === 'ap-4')?.status).toBe('pending')
    expect(st().decideApproval('ap-5', 'approved', '', AGENT)).toBe(false)
    expect(spec('spec-0004').signature).toBeNull()
    st().answerQuestion('s-14', { optionId: 'a' }, AGENT)
    expect(st().questions.find((q) => q.id === 's-14')?.status).toBe('open')
    const adr = st().decisions.find((d) => d.status === 'proposed')
    if (adr) expect(st().acceptDecision(adr.id, adr.options[0].id, AGENT)).toBe(false)
    expect(st().supersedeDecision('adr-3', { title: 'x', reason: 'y' }, AGENT)).toBeNull()
    const cycles = st().cycles.length
    st().deleteCycle(st().cycles[0].id, AGENT)
    expect(st().cycles).toHaveLength(cycles)
    expect(st().rejectSpec('spec-0004', 'hayır', AGENT)).toBe(false)
    const denied = st().audit.filter((a) => a.result === 'reddedildi' && a.actor === 'business-analyst')
    expect(denied.map((a) => a.action)).toEqual(expect.arrayContaining(['signSpec', 'decideApproval', 'answerQuestion', 'supersedeDecision', 'deleteCycle', 'rejectSpec']))
  })

  it('ajan soru açar, yorum yazar, iş ve belge oluşturur, işi günceller; imzasız spec kuralına tabidir', () => {
    const q = st().createQuestion({ projectId: 'sr', title: 'Ajan sorusu' }, AGENT)!
    expect(q.askedBy).toBe('business-analyst')
    expect(st().addComment('question', q.id, 'ek bilgi', AGENT)).toBe(true)
    expect(st().questions.find((x) => x.id === q.id)?.comments[0].author).toBe('business-analyst')
    const t = st().createIssue({ projectId: 'sr', title: 'Ajan işi' }, AGENT)!
    expect(t.activity[0].actor).toBe('business-analyst')
    expect(st().updateIssue(t.id, { priority: 'high' }, AGENT)).toBe(true)
    expect(st().createDoc({ projectId: 'sr', title: 'Not' }, AGENT)!.title).toBe('Not')
    patchSpec('spec-0003', { status: 'awaiting_signature', signature: null })
    expect(st().moveIssue('sri-51', 'doing', AGENT)).toBe(false)
    expect(st().audit.some((a) => a.actor === 'business-analyst' && a.action === 'createQuestion' && a.result === 'başarılı')).toBe(true)
  })

  it('ajan izin listesinde imza, onay ve silme eylemi yoktur', () => {
    for (const a of ['signSpec', 'decideApproval', 'rejectSpec', 'requestSpecChange', 'acceptDecision', 'supersedeDecision', 'deleteCycle', 'deleteModule', 'answerQuestion']) expect(AGENT_ACTIONS.has(a)).toBe(false)
  })
})

describe('5. ret ve değişiklik isteği onayı kapatır; gerekçe zorunlu', () => {
  it('rejectSpec bağlı onayı reddedildi yapar, sayaç düşer', () => {
    const before = selectCountsFor(st()).approvals
    expect(st().rejectSpec('spec-0004', '  ')).toBe(false)
    expect(st().approvals.find((a) => a.id === 'ap-5')?.status).toBe('pending')
    expect(st().rejectSpec('spec-0004', 'Kapsam geniş')).toBe(true)
    expect(st().approvals.find((a) => a.id === 'ap-5')).toMatchObject({ status: 'rejected', decision: { note: 'Kapsam geniş' } })
    expect(selectCountsFor(st()).approvals).toBe(before - 1)
  })

  it('requestSpecChange bağlı onayı kapatır ve boş gerekçeyi reddeder', () => {
    expect(st().requestSpecChange('spec-0004', '')).toBe(false)
    expect(spec('spec-0004').status).toBe('awaiting_signature')
    expect(st().requestSpecChange('spec-0004', 'AS-4 eksik')).toBe(true)
    expect(spec('spec-0004').status).toBe('changes_requested')
    expect(st().approvals.find((a) => a.id === 'ap-5')?.status).toBe('rejected')
    expect(spec('spec-0004').comments.at(-1)?.text).toBe('AS-4 eksik')
  })

  it('decideApproval: gerekçesiz ret olmaz; imza onayı spec kurallarını atlayamaz', () => {
    expect(st().decideApproval('ap-4', 'rejected')).toBe(false)
    expect(st().decideApproval('ap-4', 'rejected', '   ')).toBe(false)
    expect(st().approvals.find((a) => a.id === 'ap-4')?.status).toBe('pending')
    expect(st().decideApproval('ap-4', 'rejected', 'Önce testler.')).toBe(true)
    patchSpec('spec-0004', { status: 'draft' })
    expect(st().decideApproval('ap-5', 'approved')).toBe(false)
    expect(st().approvals.find((a) => a.id === 'ap-5')?.status).toBe('pending')
    patchSpec('spec-0004', { status: 'awaiting_signature' })
    expect(st().decideApproval('ap-5', 'rejected', 'Hayır')).toBe(true)
    expect(spec('spec-0004').status).toBe('changes_requested') // F-4: ret kalıcı değil
  })
})

describe('6. tek görünürlük seçicisi', () => {
  it('visibility alanı olmayan kayıt müşteri görünümünde gizli; kapsam uygulanır', () => {
    expect(isVisible({ projectId: 'sr' }, { customerView: true })).toBe(false)
    expect(isVisible({ projectId: 'sr' }, { customerView: false })).toBe(true)
    expect(isVisible({ projectId: 'sr', visibility: 'customer' }, { customerView: true })).toBe(true)
    expect(isVisible({ projectId: 'sr', visibility: 'internal' }, { customerView: true })).toBe(false)
    expect(isVisible({ projectId: 'sr', visibility: 'customer' }, { customerView: true, scope: ['ia'] })).toBe(false)
    expect(isVisible({ projectId: 'sr' }, { customerView: false, scope: ['sr'] })).toBe(true)
    expect(visibleRecords([{ visibility: 'customer' as const }, {} as { visibility?: 'customer' }], true)).toHaveLength(1)
  })

  it('sayaçlar kapsama ve müşteri görünümüne uyar; Beklenenler sayılır', () => {
    const all = computeCounts(st(), { customerView: false })
    expect(all.expectations).toBe(4)
    expect(all.questions).toBe(st().questions.filter((q) => q.status === 'open').length)
    const sr = computeCounts(st(), { customerView: false, scope: ['sr'] })
    expect(sr.questions).toBe(st().questions.filter((q) => q.status === 'open' && q.projectId === 'sr').length)
    expect(sr.questions).toBeLessThan(all.questions)
    const customer = computeCounts(st(), { customerView: true })
    expect(customer.questions).toBe(st().questions.filter((q) => q.status === 'open' && q.visibility === 'customer').length)
    expect(customer.notifications).toBe(0) // bildirimlerin görünürlük alanı yok: varsayılan gizli
    expect(customer.approvals).toBeLessThan(all.approvals)
  })
})

describe('7. neden zinciri eylemlerde kurulur', () => {
  it('cevaptan karar: önerildi doğar, ölçütler şık artı/eksilerinden, soru bağlanır; kabul ayrı eylem', () => {
    st().answerQuestion('s-14', { optionId: 'a' })
    const id = st().convertQuestionToDecision('s-14')!
    const d = st().decisions.find((x) => x.id === id)!
    const q = st().questions.find((x) => x.id === 's-14')!
    expect(d.status).toBe('proposed')
    expect(d.criteria).toHaveLength(q.options.length * 2)
    expect(d.criteria[0]).toContain('Artı')
    expect(d.criteria[1]).toContain('Eksi')
    expect(d.links.from).toEqual(['s-14'])
    expect(d.sourceQuestionId).toBe('s-14')
    expect(q.decisionId).toBe(id)
    expect(q.links.to).toContain(id)
    expect(st().acceptDecision(id, 'a')).toBe(true)
    expect(st().decisions.find((x) => x.id === id)?.status).toBe('accepted')
  })

  it('karardan spec: yalnız kabul edilmiş karar; karar -> spec bağı', () => {
    st().answerQuestion('s-14', { optionId: 'a' })
    const id = st().convertQuestionToDecision('s-14')!
    expect(st().createSpecFromDecision(id)).toBeNull() // önerildi: spec açılamaz
    st().acceptDecision(id, 'a')
    const sid = st().createSpecFromDecision(id, { title: 'Docker proxy' })!
    const sp = spec(sid)
    expect(sp).toMatchObject({ status: 'draft', title: 'Docker proxy', version: '0.1', projectId: 'sr' })
    expect(sp.links.from).toEqual([id])
    expect(st().decisions.find((x) => x.id === id)?.links.to).toContain(sid)
    expect(sp.signature).toBeNull()
    expect(new Set(st().specs.map((x) => x.id)).size).toBe(st().specs.length)
  })

  it('createIssue specRef: spec -> iş bağı; imzasız spec iş Engelli doğar', () => {
    const t = st().createIssue({ projectId: 'sr', title: 'Yeni iş', status: 'todo', specRef: 'spec-0004' })!
    expect(t.specRef).toBe('spec-0004')
    expect(t.status).toBe('blocked')
    expect(t.links.from).toContain('spec-0004')
    expect(spec('spec-0004').links.to).toContain(t.id)
    const s3 = st().createIssue({ projectId: 'sr', title: 'İmzalı spec işi', status: 'todo', specRef: 'spec-0003' })!
    expect(s3.status).toBe('todo')
    expect(st().createIssue({ projectId: 'sr', title: 'Bağsız' })!.specRef).toBeNull()
  })

  it('teslim kaydı işlere bağlanır', () => {
    const t = st().createIssue({ projectId: 'sr', title: 'Teslim işi' })!
    expect(st().linkDelivery('dl-1', [t.id, 'yok'])).toBe(true)
    expect(issue(t.id).links.to).toContain('dl-1')
    expect(st().deliveries.find((d) => d.id === 'dl-1')?.links.from).toContain(t.id)
    expect(st().linkDelivery('dl-1', ['yok'])).toBe(false)
  })
})

describe('11. genel denetim kaydı', () => {
  it('her eylem tek kayıt yazar: aktör, eylem, kayıt, önce/sonra, sonuç', () => {
    st().answerQuestion('s-14', { optionId: 'a' })
    expect(st().audit).toHaveLength(1)
    expect(lastAudit()).toMatchObject({ actor: 'ceo', action: 'answerQuestion', recordType: 'question', recordId: 's-14', before: 'open', after: 'answered', result: 'başarılı' })
    expect(lastAudit().at).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    st().addComment('question', 's-13', 'not')
    st().createIssue({ projectId: 'sr', title: 'x' })
    st().completeExpectation('b-1', 'tamam')
    st().toggleAgentPause('appsec')
    expect(st().audit.map((a) => a.action)).toEqual(['answerQuestion', 'addComment', 'createIssue', 'completeExpectation', 'toggleAgentPause'])
  })

  it('salt eklemelidir: önceki kayıtlar değişmez; değiştirme/silme eylemi yok', () => {
    st().addComment('question', 's-13', 'a')
    const first = structuredClone(st().audit[0])
    st().addComment('question', 's-13', 'b')
    st().signSpec('spec-0005')
    expect(st().audit[0]).toEqual(first)
    expect(st().audit.length).toBeGreaterThanOrEqual(3)
    const actions = Object.keys(st()).filter((k) => typeof (st() as unknown as Record<string, unknown>)[k] === 'function')
    expect(actions.filter((k) => /audit/i.test(k))).toEqual([])
  })

  it('reddedilen eylem de yazılır; başarısız (kayıt yok) no-op yazılmaz', () => {
    st().signSpec('spec-0005')
    expect(lastAudit()).toMatchObject({ action: 'signSpec', result: 'reddedildi' })
    const n = st().audit.length
    st().moveIssue('yok', 'todo')
    expect(st().audit).toHaveLength(n)
  })
})

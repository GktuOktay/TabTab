import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from './store'
import { selectCountsFor } from './test-helpers'
import { useFlagStore } from '../ui/flags'
import { defaultPrefs, flagDecision, isQuietNow } from './prefs'

describe('mock veri', () => {
  beforeEach(() => {
    useStore.getState().resetMock()
    useFlagStore.setState({ flags: [], ringTick: 0 })
  })

  it('sözleşmedeki adetleri sağlar', () => {
    const s = useStore.getState()
    expect(s.projects.map((p) => p.title)).toEqual(['Atlas Stok', 'Güney Analiz', 'Kuzey Panel', 'TabTab'])
    for (const p of s.projects) expect(s.phases.filter((f) => f.projectId === p.id).length).toBeGreaterThanOrEqual(2)
    expect(s.questions.length).toBeGreaterThanOrEqual(12)
    expect(s.decisions.length).toBeGreaterThanOrEqual(6)
    expect(s.specs.length).toBeGreaterThanOrEqual(4)
    expect(s.issues.length).toBeGreaterThanOrEqual(25)
    expect(s.agents.length).toBe(8)
    expect(s.notifications.length).toBeGreaterThanOrEqual(30)
    expect(s.chat.length).toBeGreaterThanOrEqual(40)
  })

  it('anahtarlar benzersizdir ve her kayıtta ortak taban vardır', () => {
    const s = useStore.getState()
    const records = [...s.questions, ...s.decisions, ...s.specs, ...s.issues, ...s.approvals, ...s.requirements, ...s.risks, ...s.deliveries, ...s.reports, ...s.docs]
    expect(new Set(records.map((r) => r.id)).size).toBe(records.length)
    for (const r of records) {
      expect(r.key && r.title && r.projectId).toBeTruthy()
      expect(['customer', 'internal']).toContain(r.visibility)
      expect(s.projects.some((p) => p.id === r.projectId)).toBe(true)
    }
  })

  it('soruyu cevaplamak sayacı düşürür, kilitler ve bildirim üretir', () => {
    const before = selectCountsFor(useStore.getState())
    useStore.getState().answerQuestion('s-14', { optionId: 'a', comment: 'Proxy olsun.' })
    const s = useStore.getState()
    const q = s.questions.find((x) => x.id === 's-14')
    expect(q?.status).toBe('answered')
    expect(q?.answer?.optionId).toBe('a')
    expect(selectCountsFor(s).questions).toBe(before.questions - 1)
    expect(selectCountsFor(s).notifications).toBe(before.notifications + 1)
    expect(s.notifications[0].title).toBe('S-14 cevaplandı')
    expect(useFlagStore.getState().flags).toHaveLength(1)
    // ikinci cevap yok sayılır (sayfa kilitli)
    s.answerQuestion('s-14', { optionId: 'b' })
    expect(useStore.getState().questions.find((x) => x.id === 's-14')?.answer?.optionId).toBe('a')
  })

  it('spec imzası imza kaydı üretir ve ilgili onay isteğini kapatır', () => {
    const before = selectCountsFor(useStore.getState())
    useStore.getState().signSpec('spec-0004')
    const s = useStore.getState()
    const sp = s.specs.find((x) => x.id === 'spec-0004')
    expect(sp?.status).toBe('signed')
    expect(sp?.signature).toMatchObject({ by: 'ceo', version: '1.2', method: 'passkey' })
    expect(s.approvals.find((a) => a.id === 'ap-5')?.status).toBe('approved')
    expect(selectCountsFor(s).approvals).toBe(before.approvals - 1)
  })

  it('onay reddi, görev durumu, mesaj ve okundu eylemleri çalışır', () => {
    const st = useStore.getState()
    st.decideApproval('ap-4', 'rejected', 'Önce testler.')
    expect(useStore.getState().approvals.find((a) => a.id === 'ap-4')?.decision?.note).toBe('Önce testler.')
    st.setTaskStatus('ian-15', 'doing')
    expect(useStore.getState().issues.find((t) => t.id === 'ian-15')?.status).toBe('doing')
    const n = useStore.getState().chat.length
    st.sendMessage('sr', '  Merhaba  ')
    expect(useStore.getState().chat.at(-1)?.text).toBe('Merhaba')
    expect(useStore.getState().chat.length).toBe(n + 1)
    st.sendMessage('sr', '   ')
    expect(useStore.getState().chat.length).toBe(n + 1)
    st.markAllNotificationsRead()
    expect(useStore.getState().notifications.every((x) => x.read)).toBe(true)
  })
})

describe('taşınan eylemler', () => {
  beforeEach(() => {
    useStore.getState().resetMock()
    useFlagStore.setState({ flags: [], ringTick: 0 })
  })

  it('cevaplanan soru karara dönüşür, karar yorum alır ve yeri alınabilir', () => {
    const st = useStore.getState()
    st.answerQuestion('s-14', { optionId: 'a', comment: 'tamam' })
    const id = useStore.getState().convertQuestionToDecision('s-14')!
    const d = useStore.getState().decisions.find((x) => x.id === id)!
    expect(d.status).toBe('proposed')
    expect(d.comments).toEqual([])
    expect(useStore.getState().questions.find((q) => q.id === 's-14')?.status).toBe('decided')
    expect(useStore.getState().addComment('decision', id, ' not ')).toBe(true)
    expect(useStore.getState().decisions.find((x) => x.id === id)?.comments[0].text).toBe('not')
    expect(useStore.getState().addComment('question', 's-14', '  ')).toBe(false)
    expect(useStore.getState().acceptDecision(id, d.chosenOptionId!)).toBe(true)
    const next = useStore.getState().supersedeDecision('adr-3', { title: 'Yeni oturum süresi', reason: 'x' })!
    expect(useStore.getState().decisions.find((x) => x.id === 'adr-3')?.supersededBy).toBe(next)
    expect(useStore.getState().acceptDecision(next, useStore.getState().decisions.find((x) => x.id === next)!.options[0].id)).toBe(true)
  })

  it('imza bağlı Engelli görevleri Yapılacak\'a geçirir ve ilgili Beklenen\'i kapatır', () => {
    const sp = useStore.getState().specs.find((x) => x.id === 'spec-0003')!
    useStore.setState((s) => ({ specs: s.specs.map((x) => (x.id === sp.id ? { ...x, status: 'awaiting_signature' as const } : x)) }))
    expect(useStore.getState().issues.find((t) => t.id === 'sri-51')?.status).toBe('blocked')
    expect(sp.links.to).toContain('sri-51')
    useStore.getState().signSpec('spec-0003')
    expect(useStore.getState().issues.find((t) => t.id === 'sri-51')?.status).toBe('todo')
    expect(useStore.getState().expectations.find((e) => e.id === 'b-2')?.status).toBe('done')
  })

  it('rapor okununca belge, Beklenen ve "Yaptım + not" akışı çalışır', () => {
    const st = useStore.getState()
    expect(st.expectations.filter((e) => e.status === 'open')).toHaveLength(4)
    st.markReportRead('rp-4')
    expect(useStore.getState().reports.find((r) => r.id === 'rp-4')?.status).toBe('read')
    expect(useStore.getState().expectations.find((e) => e.id === 'b-3')?.status).toBe('done')
    useStore.getState().completeExpectation('b-1', 'Baktım, çözüldü')
    const e = useStore.getState().expectations.find((x) => x.id === 'b-1')!
    expect(e).toMatchObject({ status: 'done', note: 'Baktım, çözüldü' })
    expect(e.doneAt).toBeTruthy()
  })

  it('belge ekler ve günceller', () => {
    const doc = useStore.getState().createDoc({ projectId: 'sr', title: 'Özet', body: 'metin', messageId: 'm-sr-1' })!
    expect(useStore.getState().docs[0].id).toBe(doc.id)
    expect(useStore.getState().messageLinks['m-sr-1']).toEqual({ kind: 'belge', recordId: doc.id })
    useStore.getState().updateDoc(doc.id, { title: 'Yeni', visibility: 'customer' })
    expect(useStore.getState().docs.find((d) => d.id === doc.id)).toMatchObject({ title: 'Yeni', visibility: 'customer' })
  })

  it('mesajdan soru ve görev üretir, anahtar benzersizdir', () => {
    const q = useStore.getState().createQuestion({ projectId: 'sr', title: 'Soru?', messageId: 'm-sr-2' })!
    const t = useStore.getState().createTask({ projectId: 'sr', title: 'İş', messageId: 'm-sr-3' })!
    const s = useStore.getState()
    expect(new Set(s.questions.map((x) => x.key)).size).toBe(s.questions.length)
    expect(new Set(s.issues.map((x) => x.key)).size).toBe(s.issues.length)
    expect(s.messageLinks['m-sr-2']).toEqual({ kind: 'soru', recordId: q.id })
    expect(s.messageLinks['m-sr-3']).toEqual({ kind: 'gorev', recordId: t.id })
    expect(s.questions.filter((x) => x.status === 'open')).toContain(q)
  })

  it('ajan ve iş paketi duraklatma, iş alımı, zamanlanmış iş', () => {
    const st = useStore.getState()
    st.toggleAgentPause('appsec')
    st.toggleWorkPackagePause('sr-wp1')
    st.setAutoIntake(false)
    st.setIntakeRule('appsec', false)
    st.setJobEnabled('j3', true)
    const s = useStore.getState()
    expect(s.agents.find((a) => a.id === 'appsec')?.paused).toBe(true)
    expect(s.workPackages.find((w) => w.id === 'sr-wp1')?.paused).toBe(true)
    expect(s.work.autoIntake).toBe(false)
    expect(s.work.intake.find((r) => r.role === 'appsec')?.enabled).toBe(false)
    expect(s.work.jobs.find((j) => j.id === 'j3')?.enabled).toBe(true)
  })

  it('seed: ister hedef bağı ve görev teslim bağı', () => {
    const s = useStore.getState()
    expect(s.requirements.find((r) => r.id === 'ist-2')?.objectiveId).toBe(2)
    expect(s.issues.find((t) => t.id === 'sri-46')?.links.to).toContain('dl-1')
  })

  it('kanal okunmamış izi store\'da tutulur', () => {
    useStore.getState().markChannelRead('sr')
    expect(useStore.getState().channels.find((c) => c.id === 'sr')?.lastReadAt).toBeTruthy()
    useStore.getState().resetMock()
    expect(useStore.getState().channels.find((c) => c.id === 'sr')?.lastReadAt).toBe('')
  })
})

describe('bildirim ayarı ve flag üretimi', () => {
  afterEach(() => vi.useRealTimers())
  const at = (h: number, m = 0) => new Date(2026, 10, 18, h, m)

  it('sessiz saat gece yarısını aşar; kapalıyken hiç sessiz değil', () => {
    const p = defaultPrefs()
    expect(isQuietNow(p, at(23, 30))).toBe(true)
    expect(isQuietNow(p, at(3))).toBe(true)
    expect(isQuietNow(p, at(8))).toBe(false)
    expect(isQuietNow(p, at(12))).toBe(false)
    expect(isQuietNow({ ...p, quiet: false }, at(3))).toBe(false)
  })

  it('"Sessiz" olay flag çıkarmaz; sessiz saatte yalnız Acil gelir', () => {
    const p = defaultPrefs()
    expect(flagDecision(p, 'Ajan etkinliği', at(12)).show).toBe(false)
    expect(flagDecision(p, 'Yeni soru', at(12))).toEqual({ show: true, urgent: false })
    expect(flagDecision(p, 'Yeni soru', at(2)).show).toBe(false)
    expect(flagDecision(p, 'Ajan takıldı', at(2))).toEqual({ show: true, urgent: true })
    const off = { ...p, matrix: { ...p.matrix, 'Yeni soru': [false, true, true, 'Normal'] as [boolean, boolean, boolean, 'Normal'] } }
    expect(flagDecision(off, 'Yeni soru', at(12)).show).toBe(false)
  })

  it('ajan sorusu ayara göre flag üretir; ayar saklanır', () => {
    useStore.getState().resetMock()
    useFlagStore.setState({ flags: [], ringTick: 0 })
    vi.useFakeTimers()
    vi.setSystemTime(at(12))
    useStore.getState().createQuestion({ projectId: 'sr', title: 'A?', askedBy: 'business-analyst' })
    expect(useFlagStore.getState().flags).toHaveLength(1)
    useStore.getState().setNotifPrefs({ matrix: { ...useStore.getState().prefs.matrix, 'Yeni soru': [true, true, true, 'Sessiz'] } })
    useStore.getState().createQuestion({ projectId: 'sr', title: 'B?', askedBy: 'business-analyst' })
    expect(useFlagStore.getState().flags).toHaveLength(1)
    expect(JSON.parse(localStorage.getItem('tabtab-bildirim-ayar')!).matrix['Yeni soru'][3]).toBe('Sessiz')
  })
})


describe('mock denetim kaydı', () => {
  it('örnek veride tek kuyruk satırı vardır; beyan zamanı sunucu zamanından öncedir', () => {
    const marked = useStore.getInitialState().audit.filter((a) => a.queuedAt)
    expect(marked).toHaveLength(1)
    expect(marked[0]!.queuedAt! < marked[0]!.at).toBe(true)
  })
})

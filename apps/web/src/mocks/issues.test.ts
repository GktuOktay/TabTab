import { beforeEach, describe, expect, it } from 'vitest'
import { useStore } from './store'

const st = () => useStore.getState()
const issue = (id: string) => st().issues.find((t) => t.id === id)!

describe('iş modeli (seed)', () => {
  beforeEach(() => st().resetMock())

  it('en az 60 iş, dört projeye dağılmış; anahtarlar benzersiz', () => {
    const s = st()
    expect(s.issues.length).toBeGreaterThanOrEqual(60)
    expect(new Set(s.issues.map((t) => t.projectId)).size).toBe(4)
    expect(new Set(s.issues.map((t) => t.key)).size).toBe(s.issues.length)
    expect(new Set(s.issues.map((t) => t.id)).size).toBe(s.issues.length)
  })

  it('her proje için yedi durum, 3 cycle, faz sayısı kadar modül ve etiketler var', () => {
    const s = st()
    for (const p of s.projects) {
      expect(s.issueStates.filter((x) => x.projectId === p.id)).toHaveLength(7)
      expect(s.cycles.filter((c) => c.projectId === p.id).map((c) => c.status).sort()).toEqual(['active', 'completed', 'upcoming'])
      expect(s.modules.filter((m) => m.projectId === p.id)).toHaveLength(s.phases.filter((f) => f.projectId === p.id).length)
      expect(s.labels.filter((l) => l.projectId === p.id).length).toBeGreaterThan(3)
    }
  })

  it('işlerin durum, cycle, modül, etiket, ebeveyn ve ilişki bağları tutarlı', () => {
    const s = st()
    const byId = new Map(s.issues.map((t) => [t.id, t]))
    for (const t of s.issues) {
      expect(s.issueStates.find((x) => x.id === t.stateId)?.slug).toBe(t.status)
      expect(t.activity.length).toBeGreaterThan(0)
      if (t.cycleId) expect(s.cycles.find((c) => c.id === t.cycleId)?.projectId).toBe(t.projectId)
      if (t.moduleId) expect(s.modules.find((m) => m.id === t.moduleId)?.projectId).toBe(t.projectId)
      for (const l of t.labelIds) expect(s.labels.find((x) => x.id === l)?.projectId).toBe(t.projectId)
      if (t.parentId) expect(byId.get(t.parentId)?.projectId).toBe(t.projectId)
      for (const r of t.relations) expect(byId.get(r.issueId)?.relations.some((x) => x.issueId === t.id)).toBe(true)
    }
    expect(s.issues.some((t) => t.parentId)).toBe(true)
    expect(s.issues.some((t) => t.relations.length)).toBe(true)
    expect(s.issues.some((t) => t.comments.length)).toBe(true)
  })

  it('eski görevler korunur: aynı id, durum ve bağlı teslim', () => {
    expect(issue('sri-51').status).toBe('blocked')
    expect(issue('sri-51').priority).toBe('urgent')
    expect(issue('sri-46').links.to).toContain('dl-1')
    expect(issue('sri-51').assignees).toEqual(['react-engineer'])
  })
})

describe('iş eylemleri', () => {
  beforeEach(() => st().resetMock())

  it('createIssue sıradaki anahtarı verir ve "oluşturuldu" yazar', () => {
    const before = Math.max(...st().issues.filter((t) => t.projectId === 'sr').map((t) => t.sequence))
    const t = st().createIssue({ projectId: 'sr', title: '  Yeni iş  ', priority: 'high' })!
    expect(t.key).toBe(`SRI-${before + 1}`)
    expect(t.title).toBe('Yeni iş')
    expect(t.status).toBe('backlog')
    expect(issue(t.id).activity[0].kind).toBe('created')
    expect(st().createIssue({ projectId: 'sr', title: 'Bir tane daha' })!.key).toBe(`SRI-${before + 2}`)
  })

  it('updateIssue her değişen alan için etkinlik yazar, değişmeyende false döner', () => {
    const n = issue('sri-44').activity.length
    expect(st().updateIssue('sri-44', { priority: 'urgent', title: 'Yeni ad' })).toBe(true)
    const t = issue('sri-44')
    expect(t.activity).toHaveLength(n + 2)
    const pr = t.activity.find((a) => a.field === 'Öncelik')!
    expect(pr).toMatchObject({ actor: 'ceo', from: 'Orta', to: 'Acil', kind: 'updated' })
    expect(st().updateIssue('sri-44', { priority: 'urgent' })).toBe(false)
    expect(issue('sri-44').activity).toHaveLength(n + 2)
    expect(st().updateIssue('yok', { title: 'x' })).toBe(false)
  })

  it('updateIssue durum ile stateId birlikte günceller', () => {
    st().updateIssue('ian-15', { stateId: 'ia-doing' })
    expect(issue('ian-15')).toMatchObject({ status: 'doing', stateId: 'ia-doing' })
    st().updateIssue('ian-15', { status: 'review' })
    expect(issue('ian-15')).toMatchObject({ status: 'review', stateId: 'ia-review' })
  })

  it('moveIssue kısa ad ya da stateId alır; aynı duruma taşımak false; engelli iş açılınca Beklenen kapanır', () => {
    expect(st().moveIssue('ian-15', 'doing')).toBe(true)
    expect(st().moveIssue('ian-15', 'ia-review')).toBe(true)
    expect(issue('ian-15').status).toBe('review')
    expect(st().moveIssue('ian-15', 'review')).toBe(false)
    expect(st().moveIssue('ian-15', 'yok-durum')).toBe(false)
    expect(issue('ian-15').activity.some((a) => a.field === 'Durum' && a.to === 'İncelemede')).toBe(true)
    const open = st().expectations.filter((e) => e.status === 'open' && e.links.from.includes('sri-51'))
    expect(open.length).toBeGreaterThan(0)
    st().moveIssue('sri-51', 'todo')
    expect(st().expectations.filter((e) => e.status === 'open' && e.links.from.includes('sri-51'))).toHaveLength(0)
  })

  it('eski görev eylemleri yeni eylemlere yönlenir', () => {
    st().setTaskStatus('ian-15', 'doing')
    expect(issue('ian-15').status).toBe('doing')
    st().setTaskPaused('sri-45', true)
    expect(issue('sri-45').paused).toBe(true)
    const t = st().createTask({ projectId: 'tt', title: 'Görev' })!
    expect(t.status).toBe('todo')
    expect(issue(t.id).dueDate).toBeTruthy()
  })

  it('bulkUpdate değişen iş sayısını döndürür', () => {
    expect(st().bulkUpdate(['sri-44', 'sri-45', 'yok'], { priority: 'low', assignees: ['qa-engineer'] })).toBe(2)
    expect(issue('sri-45')).toMatchObject({ priority: 'low', assignees: ['qa-engineer'] })
    expect(st().bulkUpdate(['sri-44', 'sri-45'], { priority: 'low' })).toBe(0)
  })

  it('addIssueComment yorum ve etkinlik ekler; boş metin reddedilir', () => {
    const n = issue('sri-44').comments.length
    expect(st().addIssueComment('sri-44', '   ')).toBe(false)
    expect(st().addIssueComment('sri-44', ' Merhaba ')).toBe(true)
    const t = issue('sri-44')
    expect(t.comments).toHaveLength(n + 1)
    expect(t.comments.at(-1)).toMatchObject({ author: 'ceo', text: 'Merhaba' })
    expect(t.activity.at(-1)?.kind).toBe('comment')
  })

  it('archiveIssue silmez, arşivler', () => {
    const total = st().issues.length
    expect(st().archiveIssue('sri-44')).toBe(true)
    expect(st().issues).toHaveLength(total)
    expect(issue('sri-44').archived).toBe(true)
    expect(st().archiveIssue('sri-44')).toBe(false)
  })

  it('setIssueParent: kendisi, döngü ve başka proje reddedilir', () => {
    expect(st().setIssueParent('sri-44', 'sri-45')).toBe(true)
    expect(issue('sri-44').parentId).toBe('sri-45')
    expect(st().setIssueParent('sri-44', 'sri-44')).toBe(false)
    expect(st().setIssueParent('sri-45', 'sri-44')).toBe(false)
    expect(st().setIssueParent('sri-44', 'ttb-1')).toBe(false)
    expect(st().setIssueParent('sri-44', null)).toBe(true)
    expect(issue('sri-44').parentId).toBeNull()
  })

  it('addRelation iki yana yazar (ters tür), tekrar ve kendine ilişki reddedilir; removeRelation ikisini siler', () => {
    expect(st().addRelation('sri-44', 'blocks', 'sri-60')).toBe(true)
    expect(issue('sri-44').relations).toContainEqual({ type: 'blocks', issueId: 'sri-60' })
    expect(issue('sri-60').relations).toContainEqual({ type: 'blocked_by', issueId: 'sri-44' })
    expect(st().addRelation('sri-60', 'relates', 'sri-44')).toBe(false)
    expect(st().addRelation('sri-44', 'relates', 'sri-44')).toBe(false)
    expect(st().removeRelation('sri-44', 'sri-60')).toBe(true)
    expect(issue('sri-60').relations.some((r) => r.issueId === 'sri-44')).toBe(false)
  })

  it('cycle ve modül: oluştur, güncelle, sil (işler boşta kalır)', () => {
    const c = st().createCycle({ projectId: 'sr', name: 'Cycle 9', start: '2030-01-01', end: '2030-01-07' })!
    expect(c.status).toBe('upcoming')
    st().updateCycle(c.id, { name: 'Cycle 9b' })
    expect(st().cycles.find((x) => x.id === c.id)?.name).toBe('Cycle 9b')
    st().updateIssue('sri-44', { cycleId: c.id })
    st().deleteCycle(c.id)
    expect(st().cycles.some((x) => x.id === c.id)).toBe(false)
    expect(issue('sri-44').cycleId).toBeNull()
    const m = st().createModule({ projectId: 'sr', name: 'Yeni modül', start: '2030-01-01', end: '2030-02-01' })!
    st().updateIssue('sri-44', { moduleIds: [m.id] })
    st().deleteModule(m.id)
    expect(issue('sri-44').moduleId).toBeNull()
    expect(issue('sri-44').moduleIds).toEqual([])
    expect(st().createLabel({ projectId: 'sr', name: 'X', color: '#000' })!.projectId).toBe('sr')
  })

  it('modül kümesi: moduleId tek başına diğer modülleri silmez, moduleIds kümeyi değiştirir, modül silinince kümeden çıkar', () => {
    const mk = (name: string) => st().createModule({ projectId: 'sr', name, start: '2030-01-01', end: '2030-02-01' })!
    const [a, b, c] = [mk('A'), mk('B'), mk('C')]
    st().updateIssue('sri-44', { moduleIds: [a.id, b.id] })
    expect(issue('sri-44')).toMatchObject({ moduleId: a.id, moduleIds: [a.id, b.id] })
    st().updateIssue('sri-44', { moduleId: b.id })
    expect(issue('sri-44')).toMatchObject({ moduleId: b.id, moduleIds: [b.id, a.id] })
    st().updateIssue('sri-44', { moduleId: c.id })
    expect(issue('sri-44')).toMatchObject({ moduleId: c.id, moduleIds: [c.id, b.id, a.id] })
    expect(issue('sri-44').activity.at(-1)).toMatchObject({ field: 'Modül', to: 'C, B, A' })
    const n = issue('sri-44').activity.length
    st().updateIssue('sri-44', { moduleId: c.id }) // değişiklik yok
    expect(issue('sri-44').activity).toHaveLength(n)
    st().deleteModule(c.id)
    expect(issue('sri-44')).toMatchObject({ moduleId: b.id, moduleIds: [b.id, a.id] })
    st().updateIssue('sri-44', { moduleIds: [] })
    expect(issue('sri-44')).toMatchObject({ moduleId: null, moduleIds: [] })
    const t = st().createIssue({ projectId: 'sr', title: 'Çok modüllü', moduleIds: [a.id, b.id] })!
    expect(issue(t.id)).toMatchObject({ moduleId: a.id, moduleIds: [a.id, b.id] })
  })

  it('imzalamak bağlı Engelli işleri Yapılacak\'a geçirir ve etkinlik yazar', () => {
    useStore.setState((x) => ({ specs: x.specs.map((sp) => (sp.id === 'spec-0003' ? { ...sp, status: 'awaiting_signature' as const } : sp)) }))
    st().signSpec('spec-0003')
    const t = issue('sri-51')
    expect(t.status).toBe('todo')
    expect(t.stateId).toBe('sr-todo')
    expect(t.activity.at(-1)).toMatchObject({ field: 'Durum', to: 'Yapılacak' })
  })

  it('setScope geçersiz projeleri atar, tek projede aktif projeyi günceller', () => {
    st().setScope(['ia', 'yok', 'ia'])
    expect(st().scope).toEqual(['ia'])
    expect(st().activeProjectId).toBe('ia')
    st().setScope(['sr', 'tt'])
    expect(st().scope).toEqual(['sr', 'tt'])
    st().resetMock()
    expect(st().scope).toEqual([])
  })
})

describe('spec-0043: mock bağımlılık', () => {
  beforeEach(() => st().resetMock())
  const id = (key: string) => key.toLowerCase()

  it('seed işleri açık bağımlılığı ve görev alanı örneğini taşır', () => {
    expect(issue('sri-51').openDependencies).toEqual({ keys: ['SRI-48'], hidden: 0 })
    expect(issue('sri-48').openDependencies).toBeUndefined()
    expect(issue('sri-51').task?.taskCode).toBeTruthy()
  })

  it('bağımlılık done olunca ya da ilişki kalkınca özet kalkar', () => {
    useStore.setState((s) => ({ issues: s.issues.map((x) => (x.id === id('SRI-48') ? { ...x, status: 'done' as const } : x)) }))
    expect(issue('sri-51').openDependencies).toBeUndefined()
    st().removeRelation('sri-45', 'sri-44')
    expect(issue('sri-45').openDependencies).toBeUndefined()
  })

  it('zincir döngüsü reddedilir', () => {
    expect(st().addRelation(id('SRI-48'), 'blocked_by', id('SRI-60'))).toBe(false)
    expect(st().addRelation(id('SRI-60'), 'blocks', id('SRI-48'))).toBe(false)
  })
})

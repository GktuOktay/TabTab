import { mockAgent } from './principal'
import { beforeEach, describe, expect, it } from 'vitest'
import { AGENT_ACTIONS, useStore } from './store'
import { useFlagStore } from '../ui/flags'
import type { DiagramNode, Principal } from '@tabtab/domain'

const st = () => useStore.getState()
const AGENT: Principal = mockAgent('software-architect')
const dg = (id: string) => st().diagrams.find((d) => d.id === id)!
const last = () => st().audit.at(-1)!
const node = (id: string, label: string): DiagramNode => ({ id, label, kind: 'süreç', status: null, x: 0, y: 0 })

beforeEach(() => {
  st().resetMock()
  useFlagStore.setState({ flags: [], ringTick: 0 })
})

describe('diyagram store modeli', () => {
  it('tohum: diyagramlar, iğneler ve bekleyen öneriler store\'da; iğneler gerçek soruya bağlı', () => {
    expect(st().diagrams.length).toBe(6)
    for (const d of st().diagrams) expect(d).toMatchObject({ version: 1, projectId: expect.any(String) })
    expect(st().diagramPins.length).toBeGreaterThanOrEqual(4)
    for (const p of st().diagramPins) {
      expect(st().questions.some((q) => q.id === p.questionId)).toBe(true)
      expect(dg(p.diagramId).nodes.some((n) => n.id === p.nodeId)).toBe(true)
    }
    expect(st().diagramProposals.filter((p) => p.status === 'pending').map((p) => p.diagramId).sort()).toEqual(['sr-dagitim', 'sr-giris'])
    expect(dg('sr-giris').nodes.find((n) => n.id === 'hata')?.issueKey).toBe('SRI-51')
  })

  it('createDiagramPin: soru açar, pin kaydeder, denetim yazar; ajan da yapabilir', () => {
    const q = st().createDiagramPin('sr-giris', { nodeId: 'oturum' }, { title: 'Oturum süresi?' }, AGENT)!
    expect(q).toMatchObject({ projectId: 'sr', status: 'open', askedBy: 'software-architect', title: 'Oturum süresi?' })
    expect(q.links.from).toContain('sr-giris')
    expect(st().questions.find((x) => x.id === q.id)!.links.from).toContain('sr-giris')
    expect(st().diagramPins.at(-1)).toMatchObject({ diagramId: 'sr-giris', nodeId: 'oturum', questionId: q.id, by: 'software-architect' })
    expect(last()).toMatchObject({ action: 'createDiagramPin', actor: 'software-architect', result: 'başarılı' })
  })

  it('createDiagramPin: kenara iğneler; hedef yoksa ya da ikisi birden verilirse reddeder', () => {
    expect(st().createDiagramPin('sr-giris', { edgeId: 'form-dogrula' }, { title: 'Kenar sorusu' })).toBeTruthy()
    expect(st().diagramPins.at(-1)?.edgeId).toBe('form-dogrula')
    const n = st().diagramPins.length
    expect(st().createDiagramPin('sr-giris', { nodeId: 'yok' }, { title: 'x' })).toBeNull()
    expect(st().createDiagramPin('sr-giris', { nodeId: 'form', edgeId: 'form-dogrula' }, { title: 'x' })).toBeNull()
    expect(st().createDiagramPin('sr-giris', { nodeId: 'form' }, { title: '  ' })).toBeNull()
    expect(st().diagramPins.length).toBe(n)
    expect(last()).toMatchObject({ result: 'reddedildi' })
  })

  it('createDiagramRequest yalnız CEO; ajan reddedilir; handleDiagramRequest işlendi yapar', () => {
    expect(st().createDiagramRequest('sr-giris', 'hata', 'Log eksik', AGENT)).toBeNull()
    expect(last()).toMatchObject({ action: 'createDiagramRequest', actor: 'software-architect', result: 'reddedildi' })
    expect(st().diagramRequests).toHaveLength(0)
    const r = st().createDiagramRequest('sr-giris', 'hata', '  Log eksik ')!
    expect(r).toMatchObject({ text: 'Log eksik', status: 'open', by: 'ceo', diagramId: 'sr-giris', nodeId: 'hata' })
    expect(st().createDiagramRequest('sr-giris', 'yok', 'x')).toBeNull()
    expect(st().createDiagramRequest('sr-giris', 'hata', '   ')).toBeNull()
    expect(st().handleDiagramRequest(r.id, AGENT)).toBe(true)
    expect(st().diagramRequests[0]).toMatchObject({ status: 'handled', handledBy: 'software-architect' })
    expect(st().handleDiagramRequest(r.id, AGENT)).toBe(false)
  })

  it('ajan öneri oluşturur ama kabul/ret edemez; graf CEO kabulüne kadar değişmez', () => {
    const p = st().proposeDiagramChange('sr-yedek', { summary: 'Şifreli yedek adımı', addNodes: [node('sifre', 'Şifrele')], addEdges: [{ id: 'betik-sifre', source: 'betik', target: 'sifre' }] }, AGENT)!
    expect(p).toMatchObject({ status: 'pending', by: 'software-architect' })
    expect(dg('sr-yedek').nodes).toHaveLength(3)
    expect(st().notifications[0].title).toContain('Diyagram önerisi')

    expect(st().acceptProposal(p.id, AGENT)).toBe(false)
    expect(last()).toMatchObject({ action: 'acceptProposal', actor: 'software-architect', result: 'reddedildi' })
    expect(st().rejectProposal(p.id, AGENT)).toBe(false)
    expect(st().diagramProposals.find((x) => x.id === p.id)!.status).toBe('pending')

    expect(st().acceptProposal(p.id)).toBe(true)
    const d = dg('sr-yedek')
    expect(d.nodes.map((n) => n.id)).toContain('sifre')
    expect(d.edges.map((e) => e.id)).toContain('betik-sifre')
    expect(d.version).toBe(2)
    expect(d.mermaid).toContain('Şifrele')
    expect(last()).toMatchObject({ action: 'acceptProposal', actor: 'ceo', before: 'pending', after: 'accepted' })
    // karara bağlanmış öneri tekrar kabul edilemez
    expect(st().acceptProposal(p.id)).toBe(false)
    expect(st().rejectProposal(p.id)).toBe(false)
  })

  it('kabul silinen düğümü ve ona bağlı kenarları graftan çıkarır; ret grafı değiştirmez', () => {
    const before = dg('sr-dagitim')
    const prop = st().diagramProposals.find((x) => x.diagramId === 'sr-dagitim')!
    expect(prop.removeEdges).toEqual(['ajan-sock'])
    expect(st().rejectProposal(prop.id)).toBe(true)
    expect(dg('sr-dagitim').edges).toEqual(before.edges)
    expect(dg('sr-dagitim').version).toBe(1)

    const p2 = st().proposeDiagramChange('sr-dagitim', { summary: 'Soketi kaldır', removeNodes: ['sock'] })!
    st().acceptProposal(p2.id)
    const d = dg('sr-dagitim')
    expect(d.nodes.some((n) => n.id === 'sock')).toBe(false)
    expect(d.edges.some((e) => e.source === 'sock' || e.target === 'sock')).toBe(false)
  })

  it('geçersiz öneri reddedilir (boş, var olan düğüm, olmayan uç)', () => {
    const n = st().diagramProposals.length
    expect(st().proposeDiagramChange('sr-yedek', { summary: ' ' , addNodes: [node('x', 'X')] })).toBeNull()
    expect(st().proposeDiagramChange('sr-yedek', { summary: 'boş' })).toBeNull()
    expect(st().proposeDiagramChange('sr-yedek', { summary: 'var', addNodes: [node('veri', 'Tekrar')] })).toBeNull()
    expect(st().proposeDiagramChange('sr-yedek', { summary: 'uç', addEdges: [{ id: 'a-b', source: 'veri', target: 'yok' }] })).toBeNull()
    expect(st().proposeDiagramChange('sr-yedek', { summary: 'sil', removeNodes: ['yok'] })).toBeNull()
    expect(st().diagramProposals.length).toBe(n)
  })

  it('applyMermaid yalnız CEO; ayrıştırma hatasında graf ve sürüm değişmez; başarıda sürüm artar', () => {
    const before = dg('sr-yedek')
    expect(st().applyMermaid('sr-yedek', 'flowchart LR\n a --> b', AGENT)).toMatchObject({ ok: false })
    expect(last()).toMatchObject({ action: 'applyMermaid', result: 'reddedildi' })
    const bad = st().applyMermaid('sr-yedek', 'flowchart LR\n a -.-> b')
    expect(bad).toMatchObject({ ok: false, error: expect.stringContaining('Satır 2') })
    expect(dg('sr-yedek')).toEqual(before)
    expect(st().applyMermaid('sr-yedek', 'flowchart LR\n veri[(Üretim verisi)] --> yeni[Yeni adım]')).toEqual({ ok: true })
    const d = dg('sr-yedek')
    expect(d.version).toBe(2)
    expect(d.nodes.map((x) => x.id)).toEqual(['veri', 'yeni'])
    expect(d.nodes[0]).toMatchObject({ x: 0, y: 60, status: 'done' }) // konum ve durum korunur
    expect(d.steps.every((s) => s.nodes.every((id) => d.nodes.some((x) => x.id === id)))).toBe(true)
    expect(last()).toMatchObject({ action: 'applyMermaid', before: 'v1', after: 'v2' })
  })

  it('createDiagram: ajan çizebilir; hata başarısızlık döner', () => {
    expect(st().createDiagram({ projectId: 'sr', title: 'Yeni', mermaid: 'flowchart TD\n a --> b' }, AGENT)).toMatchObject({ ok: true })
    expect(st().diagrams.at(-1)).toMatchObject({ title: 'Yeni', projectId: 'sr', visibility: 'internal', version: 1 })
    expect(st().createDiagram({ projectId: 'sr', title: 'Kötü', mermaid: 'pie\n "a": 1' })).toMatchObject({ ok: false })
    expect(st().createDiagram({ projectId: 'yok', title: 'x', mermaid: 'flowchart LR\n a --> b' })).toMatchObject({ ok: false })
  })

  it('AGENT_ACTIONS: öneri, pin, çizim ve isteği işleme var; kabul/ret/uygulama/CEO notu yok', () => {
    for (const a of ['proposeDiagramChange', 'createDiagramPin', 'createDiagram', 'handleDiagramRequest']) expect(AGENT_ACTIONS.has(a), a).toBe(true)
    for (const a of ['acceptProposal', 'rejectProposal', 'applyMermaid', 'createDiagramRequest']) expect(AGENT_ACTIONS.has(a), a).toBe(false)
  })
})

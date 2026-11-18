import { afterEach, describe, expect, it } from 'vitest'
import { etagOf } from '../work/env.js'
import { ALL_SCOPES, call, idem, mcpEnv, type McpEnv } from './env.js'

// WP-12 (F-61..F-63, F-99): zengin soru türleri, soru turu, tipli cevap, taslak, "cevabınla değiştirdim".
let m: McpEnv
afterEach(async () => m?.close())

interface Opt {
  id: string
  label: string
  diagram?: { diagramId: string; nodeIds: string[] }
}
interface Q {
  id: string
  key: string
  status: string
  kind: string
  roundId: string | null
  roundTitle: string | null
  options: Opt[]
  typeSpec?: Record<string, unknown>
  recommendedValue: { kind: string; optionIds?: string[]; value?: unknown } | null
  answer: { value?: { kind: string; optionIds?: string[]; value?: unknown }; custom?: string; comment: string } | null
  draft: { value: unknown; comment: string } | null
  changeReports?: Array<{ id: string; summary: string; changes: Array<{ ref: string }> }>
}
const detail = async (id: string) => {
  const r = await m.ceo('GET', `/questions/${id}`)
  return { q: r.json() as Q, etag: etagOf(r) }
}
const counters = async (): Promise<number> => ((await m.ceo('GET', '/counters')).json() as { questions: number }).questions

async function setup() {
  m = await mcpEnv()
  const p = await m.project('SR')
  const a = await m.agent('asker', ALL_SCOPES)
  const c = await m.client(a.token)
  return { p, a, c }
}

describe('WP-12 soru turu: ajan 3 tipli soru gönderir', () => {
  it('çoklu seçim + sıralama (öneri sırası) + sayı; tur başlığı, öneri kimliklere çevrilir, sayaç 3', async () => {
    const { p, c } = await setup()
    const round = { roundId: 'kurulum-1', roundTitle: 'Kurulum kararları' }
    const multi = await call(c, 'ask_question', { projectId: p.id, title: 'Hangi kanallar?', kind: 'multi', spec: { min: 1, max: 2 }, options: [{ label: 'E-posta' }, { label: 'SMS' }, { label: 'Push' }], recommended: { options: [0, 2] }, ...round, idempotencyKey: idem() })
    const rank = await call(c, 'ask_question', { projectId: p.id, title: 'Öncelik sırası?', kind: 'ranking', options: [{ label: 'Hız' }, { label: 'Güvenlik' }, { label: 'Maliyet' }], recommended: { options: [1, 0, 2] }, recommendation: 'Önce güvenlik', ...round, idempotencyKey: idem() })
    const num = await call(c, 'ask_question', { projectId: p.id, title: 'Kaç gün?', kind: 'number', spec: { min: 1, max: 30, unit: 'gün' }, recommended: { number: 14 }, ...round, idempotencyKey: idem() })
    for (const r of [multi, rank, num]) expect(r.isError, r.text).toBe(false)
    expect(await counters()).toBe(3)

    const mq = (await detail(multi.s.id)).q
    expect(mq).toMatchObject({ kind: 'multi', roundId: 'kurulum-1', roundTitle: 'Kurulum kararları', typeSpec: { min: 1, max: 2 } })
    expect(mq.recommendedValue).toEqual({ kind: 'multi', optionIds: [mq.options[0]!.id, mq.options[2]!.id] })
    const rq = (await detail(rank.s.id)).q
    expect(rq.recommendedValue).toEqual({ kind: 'ranking', optionIds: [rq.options[1]!.id, rq.options[0]!.id, rq.options[2]!.id] })
    expect((await detail(num.s.id)).q.recommendedValue).toEqual({ kind: 'number', value: 14 })
    // eski çağrı: tür vermeyen soru tek seçimdir
    const old = await call(c, 'ask_question', { projectId: p.id, title: 'Eski', options: [{ label: 'A' }], idempotencyKey: idem() })
    expect((await detail(old.s.id)).q).toMatchObject({ kind: 'single', roundId: null, recommendedValue: null })
  })

  it('tür/şık/sınır/öneri tutarsızlıkları ve yabancı diyagram reddedilir', async () => {
    const { p, c } = await setup()
    const bad = async (extra: Record<string, unknown>) => (await call(c, 'ask_question', { projectId: p.id, title: 'X', idempotencyKey: idem(), ...extra })).isError
    expect(await bad({ kind: 'multi', options: [{ label: 'A' }] })).toBe(true) // en az 2 şık
    expect(await bad({ kind: 'number', options: [{ label: 'A' }] })).toBe(true) // şıksız tür
    expect(await bad({ kind: 'number', spec: { min: 5, max: 1 } })).toBe(true)
    expect(await bad({ kind: 'yesno', recommended: { number: 3 } })).toBe(true) // öneri türe uymuyor
    expect(await bad({ kind: 'multi', spec: { max: 1 }, options: [{ label: 'A' }, { label: 'B' }], recommended: { options: [0, 1] } })).toBe(true) // öneri sınırı aşıyor
    expect(await bad({ kind: 'text', recommended: { yes: true } })).toBe(true)
    expect(await bad({ options: [{ label: 'A', diagram: { diagramId: '01JZZZZZZZZZZZZZZZZZZZZZZZ', nodeIds: ['n'] } }] })).toBe(true)
    expect(await bad({ kind: 'yesno', recommended: { yes: true } })).toBe(false)
  })

  it('"diyagramda göster": şık diyagram düğümlerine bağlanır; kimlik görünümde döner', async () => {
    const { p, c } = await setup()
    const g = (await m.ceo('POST', '/diagrams', { body: { projectId: p.id, title: 'Akış', body: { nodes: [{ id: 'karar', label: 'Doğrula', kind: 'karar', status: null, x: 0, y: 0 }], edges: [], steps: [] } } })).json() as { id: string }
    const r = await call(c, 'ask_question', { projectId: p.id, title: 'Hangi adım?', options: [{ label: 'Doğrula', diagram: { diagramId: g.id, nodeIds: ['karar'] } }, { label: 'Atla' }], idempotencyKey: idem() })
    expect(r.isError, r.text).toBe(false)
    const q = (await detail(r.s.id)).q
    expect(q.options[0]!.diagram).toEqual({ diagramId: g.id, nodeIds: ['karar'] })
    expect(q.options[1]!.diagram).toBeUndefined()
  })
})

describe('WP-12 tipli cevap', () => {
  it('CEO sınırlara uymayan cevapta 422, uyanda 200; ajan feed\'inde makine okur değer; tek seçim yolu tipli soruyu cevaplamaz', async () => {
    const { p, c } = await setup()
    const multi = await call(c, 'ask_question', { projectId: p.id, title: 'Kanallar?', kind: 'multi', spec: { max: 2 }, options: [{ label: 'E-posta' }, { label: 'SMS' }, { label: 'Push' }], idempotencyKey: idem() })
    const { q, etag } = await detail(multi.s.id)
    const ids = q.options.map((o) => o.id)
    const post = (body: unknown, tag = etag) => m.ceoMatch('POST', `/questions/${multi.s.id}:answer-typed`, tag, body)
    expect((await post({ value: { kind: 'multi', optionIds: ids } })).statusCode).toBe(422) // 3 > max 2
    expect((await post({ value: { kind: 'yesno', value: true } })).statusCode).toBe(422) // tür uyuşmuyor
    expect((await m.ceoMatch('POST', `/questions/${multi.s.id}/answer`, etag, { optionId: ids[0] })).statusCode).toBe(422) // eski yol
    const ok = await post({ value: { kind: 'multi', optionIds: [ids[2], ids[0]] }, comment: 'ikisi de' })
    expect(ok.statusCode, ok.body).toBe(200)
    const a = ok.json() as Q
    expect(a.status).toBe('answered')
    expect(a.answer).toMatchObject({ value: { kind: 'multi', optionIds: [ids[2], ids[0]] }, custom: 'Push, E-posta', comment: 'ikisi de' })
    expect(await counters()).toBe(0)
    expect(m.env.auditRows("action='answerQuestion' AND result='ok'")).toHaveLength(1)
    // ikinci cevap 409
    expect((await post({ value: { kind: 'multi', optionIds: [ids[0]] } }, etagOf(ok))).statusCode).toBe(409)

    const feed = await call(c, 'get_answers_since', { since: 0 })
    expect(feed.s.items).toHaveLength(1)
    expect(feed.s.items[0]).toMatchObject({ kind: 'answer', answer: { optionId: null, value: { kind: 'multi', optionIds: [ids[2], ids[0]] } }, untrusted: { comment: 'ikisi de' } })
    const gq = await call(c, 'get_question', { idOrKey: multi.s.id })
    expect(gq.s).toMatchObject({ question: { kind: 'multi' }, answer: { value: { kind: 'multi', optionIds: [ids[2], ids[0]] } } })
  })

  it('sıralama, sayı, tarih, evet/hayır doğrulanır; serbest metin değer olarak değil untrusted.text altında döner', async () => {
    const { p, c } = await setup()
    const ask = async (extra: Record<string, unknown>) => (await call(c, 'ask_question', { projectId: p.id, title: 'T', idempotencyKey: idem(), ...extra })).s.id as string
    const answer = async (id: string, value: unknown) => m.ceoMatch('POST', `/questions/${id}:answer-typed`, (await detail(id)).etag, { value })

    const rid = await ask({ kind: 'ranking', options: [{ label: 'Hız' }, { label: 'Güvenlik' }, { label: 'Maliyet' }] })
    const ro = (await detail(rid)).q.options.map((o) => o.id)
    expect((await answer(rid, { kind: 'ranking', optionIds: [ro[0], ro[1]] })).statusCode).toBe(422)
    expect((await answer(rid, { kind: 'ranking', optionIds: [ro[2], ro[0], ro[1]] })).statusCode).toBe(200)

    const nid = await ask({ kind: 'number', spec: { min: 1, max: 30, unit: 'gün', step: 1 } })
    expect((await answer(nid, { kind: 'number', value: 31 })).statusCode).toBe(422)
    expect((await answer(nid, { kind: 'number', value: 2.5 })).statusCode).toBe(422)
    expect(((await answer(nid, { kind: 'number', value: 14 })).json() as Q).answer?.custom).toBe('14 gün')

    const did = await ask({ kind: 'date', spec: { minDate: '2026-01-01' } })
    expect((await answer(did, { kind: 'date', value: '2025-12-31' })).statusCode).toBe(422)
    expect((await answer(did, { kind: 'date', value: '2026-03-04' })).statusCode).toBe(200)

    const yid = await ask({ kind: 'yesno' })
    expect((await answer(yid, { kind: 'yesno', value: false })).statusCode).toBe(200)

    const tid = await ask({ kind: 'text' })
    expect((await answer(tid, { kind: 'text', value: '   ' })).statusCode).toBe(422)
    expect((await answer(tid, { kind: 'text', value: 'Pazartesi başlayalım' })).statusCode).toBe(200)

    const feed = await call(c, 'get_answers_since', { since: 0 })
    const byQ = new Map((feed.s.items as Array<{ questionId: string; answer: { value?: Record<string, unknown> }; untrusted: { text?: string } }>).map((i) => [i.questionId, i]))
    expect(byQ.get(rid)!.answer.value).toEqual({ kind: 'ranking', optionIds: [ro[2], ro[0], ro[1]] })
    expect(byQ.get(nid)!.answer.value).toEqual({ kind: 'number', value: 14 })
    expect(byQ.get(did)!.answer.value).toEqual({ kind: 'date', value: '2026-03-04' })
    expect(byQ.get(yid)!.answer.value).toEqual({ kind: 'yesno', value: false })
    expect(byQ.get(tid)!.answer.value).toEqual({ kind: 'text' })
    expect(byQ.get(tid)!.untrusted.text).toBe('Pazartesi başlayalım')
    expect(feed.text).not.toContain('Pazartesi')
  })

  it('ajan tipli cevap veremez ve taslak kaydedemez (403)', async () => {
    const { p, a } = await setup()
    const c = await m.client(a.token)
    const r = await call(c, 'ask_question', { projectId: p.id, title: 'T', kind: 'yesno', idempotencyKey: idem() })
    const rawAgent = async (method: string, path: string, body: unknown) => fetch(`${m.url.replace('/mcp', '')}/api/v1${path}`, { method, headers: { authorization: `Bearer ${a.token}`, 'content-type': 'application/json', 'if-match': '*' }, body: JSON.stringify(body) })
    expect((await rawAgent('POST', `/questions/${r.s.id}:answer-typed`, { value: { kind: 'yesno', value: true } })).status).toBe(403)
    expect((await rawAgent('PUT', `/questions/${r.s.id}/draft`, { value: { kind: 'yesno', value: true } })).status).toBe(403)
  })
})

describe('WP-12 yarım tur taslağı', () => {
  it('CEO taslağı kaydeder (ajan akışına ve sürüme girmez), sayfa yenilenince döner; cevapla silinir', async () => {
    const { p, c } = await setup()
    const r = await call(c, 'ask_question', { projectId: p.id, title: 'Sıra?', kind: 'ranking', options: [{ label: 'A' }, { label: 'B' }], idempotencyKey: idem() })
    const { q, etag } = await detail(r.s.id)
    const ids = q.options.map((o) => o.id)
    expect((await m.ceo('PUT', `/questions/${r.s.id}/draft`, { body: { value: { kind: 'ranking', optionIds: ['yok'] } } })).statusCode).toBe(422)
    const d = await m.ceo('PUT', `/questions/${r.s.id}/draft`, { body: { value: { kind: 'ranking', optionIds: [ids[1]] }, comment: 'bir bakayım' } })
    expect(d.statusCode, d.body).toBe(200)
    expect(etagOf(d)).toBe(etag) // sürüm artmadı
    expect((await detail(r.s.id)).q.draft).toMatchObject({ value: { kind: 'ranking', optionIds: [ids[1]] }, comment: 'bir bakayım' })
    expect((await call(c, 'get_answers_since', { since: 0 })).s.items).toHaveLength(0)
    // ajan görünümü taslağı taşımaz
    const raw = await fetch(`${m.url.replace('/mcp', '')}/api/v1/questions/${r.s.id}`, { headers: { authorization: `Bearer ${(await m.agent('peek', ALL_SCOPES)).token}` } })
    expect(((await raw.json()) as Q).draft).toBeNull()
    // cevap taslağı siler
    const ok = await m.ceoMatch('POST', `/questions/${r.s.id}:answer-typed`, etag, { value: { kind: 'ranking', optionIds: [ids[1], ids[0]] } })
    expect(ok.statusCode).toBe(200)
    expect((await detail(r.s.id)).q.draft).toBeNull()
    expect((await m.ceo('PUT', `/questions/${r.s.id}/draft`, { body: { value: null } })).statusCode).toBe(409) // kapalı soruya taslak olmaz
  })
})

describe('WP-12 "cevabınla değiştirdim" (report_change_from_answer)', () => {
  it('cevaplanmadan reddedilir; sonra özet + bağlı kayıt farkı yazılır, CEO görür, bildirim gider, aynı anahtar tekrar yazmaz', async () => {
    const { p, c } = await setup()
    const r = await call(c, 'ask_question', { projectId: p.id, title: 'Zaman aşımı?', kind: 'number', spec: { unit: 'sn' }, idempotencyKey: idem() })
    const early = await call(c, 'report_change_from_answer', { id: r.s.id, summary: 'x', idempotencyKey: idem() })
    expect(early.isError).toBe(true)
    await m.ceoMatch('POST', `/questions/${r.s.id}:answer-typed`, (await detail(r.s.id)).etag, { value: { kind: 'number', value: 30 } })
    const before = ((await m.ceo('GET', '/notifications')).json() as { items: unknown[] }).items.length

    const key = idem()
    const args = { id: r.s.id, summary: 'Zaman aşımını 30 sn yaptım', changes: [{ type: 'issue', ref: 'SR-I1', summary: 'Kabul ölçütü güncellendi', before: '10 sn', after: '30 sn' }, { type: 'document', ref: 'SR-D2', summary: 'Ayar tablosu' }], idempotencyKey: key }
    const w = await call(c, 'report_change_from_answer', args)
    expect(w.isError, w.text).toBe(false)
    expect(w.s.changeId).toBeTruthy()
    expect(w.text).not.toContain('30 sn')
    const q = (await detail(r.s.id)).q
    expect(q.changeReports).toHaveLength(1)
    expect(q.changeReports![0]).toMatchObject({ summary: 'Zaman aşımını 30 sn yaptım', changes: [{ ref: 'SR-I1', before: '10 sn', after: '30 sn' }, { ref: 'SR-D2' }] })
    const notes = (await m.ceo('GET', '/notifications')).json() as { items: Array<{ title: string }> }
    expect(notes.items.length).toBe(before + 1)
    expect(notes.items.some((n) => n.title.startsWith('Cevabınla değiştirdim'))).toBe(true)
    expect(m.env.auditRows("action='reportChangeFromAnswer' AND result='ok'")).toHaveLength(1)
    expect((await call(c, 'report_change_from_answer', args)).meta.replayed).toBe(true)
    expect((await detail(r.s.id)).q.changeReports).toHaveLength(1)
    // get_question ajan için sayıyı gösterir
    expect((await call(c, 'get_question', { idOrKey: r.s.id })).s.changeReports).toEqual([expect.objectContaining({ entries: 2 })])
    // REST: CEO yazamaz (yalnız ajan)
    expect((await m.ceo('POST', `/questions/${r.s.id}/changes`, { body: { summary: 'x' } })).statusCode).toBe(403)
  })
})

import { afterEach, describe, expect, it } from 'vitest'
import { problem } from '../work/env.js'
import { body, etagOf, idemKey, recEnv, type Json, type RecEnv } from './env.js'

let w: RecEnv
afterEach(async () => w?.close())

const OPTS = [{ label: 'A', pros: 'hızlı', cons: 'pahalı' }, { label: 'B', pros: 'ucuz', cons: 'yavaş' }]
const mkQ = async (projectId: string, over: Json = {}) => {
  const r = await w.ceo('POST', '/questions', { body: { projectId, title: 'Soru', options: OPTS, ...over } })
  expect(r.statusCode, r.body).toBe(201)
  const q = body(r)
  const d = await w.ceo('GET', `/questions/${q.id}`)
  return { q, detail: body(d), etag: etagOf(d) }
}

describe('T-18 soru açma (K-15)', () => {
  it('CEO ve ajan açar: anahtar SR-S<n>, ETag, `soru` bildirimi urgent=0, sayaç, denetim; ajan için Idempotency-Key zorunlu', async () => {
    w = await recEnv()
    const p = await w.project()
    const a = await w.agent('business-analyst', ['read', 'write:questions'])
    expect((await a.req('POST', '/questions', { body: { projectId: p.id, title: 'x' } })).statusCode).toBe(428)
    const r = await a.req('POST', '/questions', { body: { projectId: p.id, title: 'Ajan sorusu', body: 'bağlam', options: OPTS, recommendation: 'A', source: 'chat' }, headers: { 'idempotency-key': idemKey() } })
    expect(r.statusCode, r.body).toBe(201)
    expect(body(r)).toMatchObject({ key: 'SR-S1' })
    expect(r.headers['x-audit-id']).toBe(w.env.auditRows("action='createQuestion'")[0]!.id)
    expect(w.env.auditRows("action='createQuestion'")[0]).toMatchObject({ actor_kind: 'agent', actor_id: 'business-analyst', token_id: a.tokenId, via: 'rest', result: 'ok' })
    const n = w.env.db.prepare("SELECT kind, urgent, visibility, project_id FROM notification WHERE kind='soru'").all()
    expect(n).toEqual([{ kind: 'soru', urgent: 0, visibility: 'internal', project_id: p.id }])
    expect(body(await w.ceo('GET', '/counters')).questions).toBe(1)
    const { q } = await mkQ(p.id)
    expect(q.key).toBe('SR-S2')
    const got = body(await w.ceo('GET', `/questions/${q.key}`))
    expect(got).toMatchObject({ status: 'open', askedBy: 'ceo', options: [{ label: 'A', pros: 'hızlı', cons: 'pahalı' }, { label: 'B' }], answer: null, comments: [], decisionId: null, rowVersion: 1 })
    expect(got.recommendation).toBeNull()
    expect(body(await w.ceo('GET', '/counters')).questions).toBe(2)
  })

  it('yetki: kapsam yoksa 403 + denied; proje token dışı 404; müşteri görünümü 403; geçersiz girdi 422 + denied (değer yok)', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const q = await w.project('IA')
    const ro = await w.agent('reader', ['read'])
    const r1 = await ro.req('POST', '/questions', { body: { projectId: p.id, title: 'x' }, headers: { 'idempotency-key': idemKey() } })
    expect([r1.statusCode, problem(r1).code]).toEqual([403, 'scope_missing'])
    const scoped = await w.agent('scoped', ['read', 'write:questions'], [p.id])
    expect((await scoped.req('POST', '/questions', { body: { projectId: q.id, title: 'x' }, headers: { 'idempotency-key': idemKey() } })).statusCode).toBe(404)
    expect((await w.ceo('POST', '/questions', { body: { projectId: p.id, title: 'x', extra: 1 } })).statusCode).toBe(422)
    expect((await w.ceo('POST', '/questions', { body: { projectId: p.id, title: '  ' } })).statusCode).toBe(422)
    expect(w.env.auditRows("action='createQuestion' AND result='denied'").length).toBeGreaterThanOrEqual(3)
    await w.ceo('PUT', '/me/customer-view', { body: { on: true } })
    const cv = await w.ceo('POST', '/questions', { body: { projectId: p.id, title: 'x' } })
    expect([cv.statusCode, problem(cv).code]).toEqual([403, 'customer_view_readonly'])
  })

  it('liste/detay: f.status süzmesi, sayfalama, kısa anahtar yalnız `project` ile (S-1 projesiz 422 ambiguous_key)', async () => {
    w = await recEnv()
    const p = await w.project()
    const a = await mkQ(p.id)
    await mkQ(p.id)
    await w.ceoMatch('POST', `/questions/${a.q.id}:withdraw`, a.etag, { reason: 'gerek kalmadı' })
    const open = body(await w.ceo('GET', '/questions?f.status=open'))
    expect([open.items.length, open.total]).toEqual([1, 1])
    const all = body(await w.ceo('GET', '/questions?limit=1'))
    expect(all.items).toHaveLength(1)
    expect(all.total).toBe(2)
    expect(body(await w.ceo('GET', `/questions?limit=1&cursor=${all.nextCursor}`)).items).toHaveLength(1)
    expect((await w.ceo('GET', '/questions?cursor=bozuk!')).statusCode).toBe(400)
    const r = await w.ceo('GET', '/questions/S-1')
    expect([r.statusCode, problem(r).code]).toEqual([422, 'ambiguous_key'])
    expect(body(await w.ceo('GET', '/questions/S-1?project=SR')).key).toBe('SR-S1')
    expect((await w.ceo('GET', '/questions/SR-S99')).statusCode).toBe(404)
  })
})

describe('T-18 cevap (K-14)', () => {
  it('CEO cevaplar: seq, soru answered, soru bildirimi okundu + cevaplandı bildirimi, ETag; tek denetim; cevap bir kez (TR-5)', async () => {
    w = await recEnv()
    const p = await w.project()
    const { q, detail, etag } = await mkQ(p.id)
    const opt = detail.options[1].id
    const r = await w.ceoMatch('POST', `/questions/${q.id}/answer`, etag, { optionId: opt, comment: 'B olsun' })
    expect(r.statusCode, r.body).toBe(200)
    expect(body(r)).toMatchObject({ status: 'answered', rowVersion: 2, answer: { optionId: opt, comment: 'B olsun', by: 'ceo' }, answerSeq: 1 })
    expect(etagOf(r)).toBe(`W/"${q.id}:2"`)
    expect(w.count('notification', "kind='soru' AND read_at IS NOT NULL")).toBe(1)
    expect(w.count('notification', "kind='bildirim' AND record_id = ?", q.id)).toBe(1)
    expect(w.env.auditRows("action='answerQuestion'")).toHaveLength(1)
    expect(() => w.env.db.prepare("UPDATE question_answer SET comment = 'x'").run()).toThrow(/question_answer_once/)
    expect(body(await w.ceo('GET', '/counters')).questions).toBe(0)
  })

  it('özel cevap ("Hiçbiri, şöyle olsun"); seçeneksiz soru; geçersiz şık 422; ikisi birden / hiçbiri 422', async () => {
    w = await recEnv()
    const p = await w.project()
    const a = await mkQ(p.id)
    const bad = await w.ceoMatch('POST', `/questions/${a.q.id}/answer`, a.etag, { optionId: '01J9Z3K8M6Q4W2T7V5X1B0C8DE' })
    expect([bad.statusCode, problem(bad).code]).toEqual([422, 'validation_failed'])
    expect((await w.ceoMatch('POST', `/questions/${a.q.id}/answer`, a.etag, {})).statusCode).toBe(422)
    expect((await w.ceoMatch('POST', `/questions/${a.q.id}/answer`, a.etag, { optionId: a.detail.options[0].id, custom: 'x' })).statusCode).toBe(422)
    const ok = await w.ceoMatch('POST', `/questions/${a.q.id}/answer`, a.etag, { custom: 'Üçüncü yol' })
    expect(ok.statusCode, ok.body).toBe(200)
    expect(body(ok).answer).toMatchObject({ optionId: null, custom: 'Üçüncü yol', comment: '' })
    const b = await mkQ(p.id, { options: undefined })
    expect((await w.ceoMatch('POST', `/questions/${b.q.id}/answer`, b.etag, { custom: 'serbest' })).statusCode).toBe(200)
  })

  it('ikinci cevap 409 question_closed + denied; eski ETag 412, ETag yok 428 (denetimsiz); ajan 403 agent_not_allowed + denied', async () => {
    w = await recEnv()
    const p = await w.project()
    const a = await w.agent('business-analyst', ['read', 'write:questions'])
    const { q, detail, etag } = await mkQ(p.id)
    const opt = detail.options[0].id
    const ag = await a.req('POST', `/questions/${q.id}/answer`, { body: { optionId: opt }, headers: { 'if-match': etag } })
    expect([ag.statusCode, problem(ag).code]).toEqual([403, 'agent_not_allowed'])
    expect(w.env.auditRows("action='answerQuestion' AND result='denied'")[0]).toMatchObject({ actor_kind: 'agent', actor_id: 'business-analyst', token_id: a.tokenId })
    expect((await w.ceo('POST', `/questions/${q.id}/answer`, { body: { optionId: opt } })).statusCode).toBe(428)
    expect((await w.ceoMatch('POST', `/questions/${q.id}/answer`, `W/"${q.id}:7"`, { optionId: opt })).statusCode).toBe(412)
    const denied0 = w.count('audit_event', "result='denied'")
    expect((await w.ceoMatch('POST', `/questions/${q.id}/answer`, etag, { optionId: opt })).statusCode).toBe(200)
    const again = await w.ceoMatch('POST', `/questions/${q.id}/answer`, `W/"${q.id}:2"`, { optionId: opt })
    expect([again.statusCode, problem(again).code, problem(again).subcode]).toEqual([409, 'rule_violation', 'question_closed'])
    expect(w.count('audit_event', "result='denied'")).toBe(denied0 + 1)
    expect(w.count('question_answer')).toBe(1)
  })
})

describe('T-18 geri çekme (K-15a)', () => {
  it('ajan yalnız kendi açtığı açık soruyu geri çeker; başkasınınki 403 + denied; CEO her açık soruyu; gerekçe zorunlu; kapalıya 409', async () => {
    w = await recEnv()
    const p = await w.project()
    const a = await w.agent('business-analyst', ['read', 'write:questions'])
    const b = await w.agent('other-agent', ['read', 'write:questions'])
    const mk = async () => {
      const r = await a.req('POST', '/questions', { body: { projectId: p.id, title: 'ajan sorusu' }, headers: { 'idempotency-key': idemKey() } })
      const g = await w.ceo('GET', `/questions/${body(r).id}`)
      return { id: body(r).id as string, etag: etagOf(g) }
    }
    const q1 = await mk()
    const other = await b.req('POST', `/questions/${q1.id}:withdraw`, { body: { reason: 'x' }, headers: { 'if-match': q1.etag } })
    expect([other.statusCode, problem(other).code]).toEqual([403, 'agent_not_allowed'])
    expect(w.env.auditRows("action='withdrawQuestion' AND result='denied'")).toHaveLength(1)
    expect((await a.req('POST', `/questions/${q1.id}:withdraw`, { body: {}, headers: { 'if-match': q1.etag } })).statusCode).toBe(422)
    const ok = await a.req('POST', `/questions/${q1.id}:withdraw`, { body: { reason: 'artık gerekmiyor' }, headers: { 'if-match': q1.etag } })
    expect(ok.statusCode, ok.body).toBe(200)
    expect(body(ok)).toMatchObject({ status: 'withdrawn', withdrawnReason: 'artık gerekmiyor' })
    expect(w.count('notification', "kind='soru' AND read_at IS NOT NULL")).toBe(1)
    const closed = await a.req('POST', `/questions/${q1.id}:withdraw`, { body: { reason: 'tekrar' }, headers: { 'if-match': etagOf(ok) } })
    expect([closed.statusCode, problem(closed).subcode]).toEqual([409, 'question_closed'])
    const q2 = await mk()
    expect((await w.ceoMatch('POST', `/questions/${q2.id}:withdraw`, q2.etag, { reason: 'CEO kapattı' })).statusCode).toBe(200)
    expect((await w.ceo('POST', `/questions/${q2.id}:withdraw`, { body: { reason: 'x' } })).statusCode).toBe(428)
  })
})

describe('T-18 sorudan karar (K-16), cevap imleci, kabul (K-17)', () => {
  it('karar `proposed` doğar: şıklar ve ölçütler, `answers` bağı, soru `converted`; cevapsız soru 409 wrong_stage; ajan 403', async () => {
    w = await recEnv()
    const p = await w.project()
    const a = await w.agent('business-analyst', ['read', 'write:questions'])
    const { q, detail, etag } = await mkQ(p.id)
    const early = await w.ceoMatch('POST', `/questions/${q.id}:to-decision`, etag)
    expect([early.statusCode, problem(early).subcode]).toEqual([409, 'wrong_stage'])
    const ag = await a.req('POST', `/questions/${q.id}:to-decision`, { headers: { 'if-match': etag } })
    expect([ag.statusCode, problem(ag).code]).toEqual([403, 'agent_not_allowed'])
    const ans = await w.ceoMatch('POST', `/questions/${q.id}/answer`, etag, { optionId: detail.options[0].id, comment: 'A' })
    const r = await w.ceoMatch('POST', `/questions/${q.id}:to-decision`, etagOf(ans))
    expect(r.statusCode, r.body).toBe(201)
    const d = body(r)
    expect(d).toMatchObject({ key: 'SR-D1', status: 'proposed', sourceQuestionId: q.id, context: '', rationale: 'A' })
    expect(d.options.map((o: Json) => o.label)).toEqual(['A', 'B'])
    expect(d.options[0].summary).toBe('Artı: hızlı. Eksi: pahalı.')
    expect(d.criteria).toEqual(['Artı · A: hızlı', 'Eksi · A: pahalı', 'Artı · B: ucuz', 'Eksi · B: yavaş'])
    expect(d.chosenOptionId).toBe(d.options[0].id)
    expect(w.count('record_link', "kind='answers' AND from_type='question' AND from_id = ? AND to_id = ?", q.id, d.id)).toBe(1)
    expect(body(await w.ceo('GET', `/questions/${q.id}`))).toMatchObject({ status: 'converted', decisionId: d.id })
    expect(w.env.auditRows("action='convertQuestionToDecision' AND result='ok'")).toHaveLength(1)
    // özel cevap: `Özel karar` şıkkı eklenir
    const b = await mkQ(p.id)
    const a2 = await w.ceoMatch('POST', `/questions/${b.q.id}/answer`, b.etag, { custom: 'Üçüncü yol' })
    const d2 = body(await w.ceoMatch('POST', `/questions/${b.q.id}:to-decision`, etagOf(a2)))
    expect(d2.options.at(-1)).toMatchObject({ label: 'Özel karar', summary: 'Üçüncü yol' })
    expect(d2.chosenOptionId).toBe(d2.options.at(-1).id)
  })

  it('cevap imleci: `since` imleç yazmaz (en az bir kez teslim); ack ileri gider, geri gitmez, var olan seq\'i aşmaz; proje kapsamı', async () => {
    w = await recEnv()
    const p = await w.project('SR')
    const q = await w.project('IA')
    const a = await w.agent('business-analyst', ['read', 'write:questions'], [p.id])
    const answer = async (projectId: string, comment: string) => {
      const x = await mkQ(projectId)
      expect((await w.ceoMatch('POST', `/questions/${x.q.id}/answer`, x.etag, { optionId: x.detail.options[0].id, comment })).statusCode).toBe(200)
      return x.q.id as string
    }
    const q1 = await answer(p.id, 'bir')
    await answer(q.id, 'başka proje')
    const q3 = await answer(p.id, 'üç')
    const first = body(await a.req('GET', '/answers?since=0'))
    expect(first.items.map((i: Json) => [i.questionId, i.seq, i.answer.comment])).toEqual([[q1, 1, 'bir'], [q3, 3, 'üç']]) // IA cevabı (seq 2) görünmez
    expect(first.cursor).toBe(3)
    expect(body(await a.req('GET', '/answers?since=0')).items).toHaveLength(2) // aynı since → aynı cevaplar
    expect(body(await a.req('GET', '/answers')).items).toHaveLength(2) // since yok → imleç 0
    expect(w.count('agent_cursor')).toBe(0) // okuma imleç yazmadı
    expect(body(await a.req('POST', '/answers:ack', { body: { upTo: 1 } })).cursor).toBe(1)
    expect(body(await a.req('GET', '/answers')).items.map((i: Json) => i.seq)).toEqual([3])
    expect(body(await a.req('POST', '/answers:ack', { body: { upTo: 0 } })).cursor).toBe(1) // geri gitmez
    expect(body(await a.req('POST', '/answers:ack', { body: { upTo: 3 } })).cursor).toBe(3)
    expect(body(await a.req('GET', '/answers')).items).toEqual([])
    expect(body(await a.req('POST', '/answers:ack', { body: { upTo: 999 } })).cursor).toBe(3) // seq'i aşmaz: gelecek cevap atlanmaz
    const q4 = await answer(p.id, 'dört')
    expect(body(await a.req('GET', '/answers')).items.map((i: Json) => i.questionId)).toEqual([q4])
    expect((await a.req('GET', '/answers?since=x')).statusCode).toBe(422)
  })

  it('kabul (C+W): assertion yoksa 403 webauthn_required, ajan 403 agent_not_allowed (denied), başka challenge 422 assertion_invalid; başarıda accepted + olay çapası; ikinci kabul 409', async () => {
    w = await recEnv()
    const p = await w.project()
    const a = await w.agent('business-analyst', ['read', 'write:questions'])
    const x = await mkQ(p.id)
    const ans = await w.ceoMatch('POST', `/questions/${x.q.id}/answer`, x.etag, { optionId: x.detail.options[0].id })
    const dec = await w.ceoMatch('POST', `/questions/${x.q.id}:to-decision`, etagOf(ans))
    const d = body(dec)
    const [o1, o2] = [d.options[0].id, d.options[1].id]
    const acc = (b: unknown, etag = etagOf(dec)) => w.ceoMatch('POST', `/decisions/${d.id}:accept`, etag, b)
    const noW = await acc({ optionId: o1 })
    expect([noW.statusCode, problem(noW).code]).toEqual([403, 'webauthn_required'])
    const ag = await a.req('POST', `/decisions/${d.id}:accept`, { body: { optionId: o1 }, headers: { 'if-match': etagOf(dec) } })
    expect([ag.statusCode, problem(ag).code]).toEqual([403, 'agent_not_allowed'])
    expect(w.env.auditRows("action='acceptDecision' AND result='denied'").map((r) => r.actor_kind)).toEqual(['ceo', 'agent'])
    // challenge o1 için alındı, istek o2 ile geliyor
    const s1 = await w.signedFor({ subjectType: 'decision', subjectId: d.id, bind: { action: 'accept', optionId: o1 } })
    const mismatch = await acc({ optionId: o2, ...s1 })
    expect([mismatch.statusCode, problem(mismatch).code]).toEqual([422, 'assertion_invalid'])
    const s2 = await w.signedFor({ subjectType: 'decision', subjectId: d.id, bind: { action: 'accept', optionId: o2 } })
    expect((await acc({ optionId: o2, ...s2 }, `W/"${d.id}:9"`)).statusCode).toBe(412)
    const s3 = await w.signedFor({ subjectType: 'decision', subjectId: d.id, bind: { action: 'accept', optionId: o2 } })
    const ok = await acc({ optionId: o2, ...s3 })
    expect(ok.statusCode, ok.body).toBe(200)
    expect(body(ok)).toMatchObject({ status: 'accepted', chosenOptionId: o2 })
    w.env.audit.flushAnchors()
    expect(w.env.spool.entries.some((e) => e.kind === 'sign')).toBe(true) // olay çapası
    expect(w.env.auditRows("action='acceptDecision' AND result='ok'")).toHaveLength(1)
    const s4 = await w.signedFor({ subjectType: 'decision', subjectId: d.id, bind: { action: 'accept', optionId: o2 } }).catch((e: Error) => e)
    expect(String(s4)).toContain('409') // kabul edilmiş karara yeni challenge alınamaz (ön kontrol)
  })

  it('yerini alma (C+W): eski karar superseded, yenisi proposed, `supersedes` bağı; kabul edilmemiş karar 409; bind dışı gövde 422 assertion_invalid', async () => {
    w = await recEnv()
    const p = await w.project()
    const d = await w.decision(p.id)
    const next = { title: 'Yeni karar', context: 'neden', options: [{ label: 'C', summary: 'üçüncü' }] }
    const cur = await w.ceo('GET', `/decisions/${d.id}`)
    const s = await w.signedFor({ subjectType: 'decision', subjectId: d.id, bind: { action: 'supersede', ...next } })
    const tampered = await w.ceoMatch('POST', `/decisions/${d.id}:supersede`, etagOf(cur), { ...next, title: 'Başka', ...s })
    expect([tampered.statusCode, problem(tampered).code]).toEqual([422, 'assertion_invalid'])
    const s2 = await w.signedFor({ subjectType: 'decision', subjectId: d.id, bind: { action: 'supersede', ...next } })
    const r = await w.ceoMatch('POST', `/decisions/${d.id}:supersede`, etagOf(cur), { ...next, ...s2 })
    expect(r.statusCode, r.body).toBe(201)
    const nd = body(r)
    expect(nd).toMatchObject({ key: 'SR-D2', status: 'proposed', title: 'Yeni karar', context: 'neden', options: [{ label: 'C', summary: 'üçüncü' }] })
    expect(body(await w.ceo('GET', `/decisions/${d.id}`))).toMatchObject({ status: 'superseded', supersededBy: nd.id })
    expect(w.count('record_link', "kind='supersedes' AND from_id = ? AND to_id = ?", nd.id, d.id)).toBe(1)
    const again = await w.signedFor({ subjectType: 'decision', subjectId: d.id, bind: { action: 'supersede', ...next } }).catch((e: Error) => e)
    expect(String(again)).toContain('409') // artık accepted değil
  })
})

describe('T-18 yorumlar (K-19)', () => {
  it('soru/karar/spec yorumu: ajan her zaman iç; metin boş 422; yok 404; yorum satır sürümünü artırmaz; denetim', async () => {
    w = await recEnv()
    const p = await w.project()
    const a = await w.agent('business-analyst', ['read', 'write:comments'])
    const { q, etag } = await mkQ(p.id)
    await w.ceo('PATCH', `/questions/${q.id}/visibility`, { body: { visibility: 'customer' }, headers: { 'if-match': etag } })
    const r = await a.req('POST', `/questions/${q.id}/comments`, { body: { text: 'ajan notu' } })
    expect(r.statusCode, r.body).toBe(201)
    expect(w.env.db.prepare("SELECT visibility FROM comment WHERE author='business-analyst'").get()).toEqual({ visibility: 'internal' })
    const c = await w.ceo('POST', `/questions/${q.id}/comments`, { body: { text: 'CEO notu' } })
    expect(w.env.db.prepare("SELECT visibility FROM comment WHERE author='ceo'").get()).toEqual({ visibility: 'customer' }) // kayıt müşteri-görünür
    expect(c.statusCode).toBe(201)
    await w.ceo('POST', `/questions/${q.id}/comments`, { body: { text: 'iç not', visibility: 'internal' } })
    expect(w.env.db.prepare("SELECT visibility FROM comment WHERE text='iç not'").get()).toEqual({ visibility: 'internal' })
    expect((await a.req('POST', `/questions/${q.id}/comments`, { body: { text: '   ' } })).statusCode).toBe(422)
    expect((await a.req('POST', '/questions/SR-S99/comments', { body: { text: 'x' } })).statusCode).toBe(404)
    expect(body(await w.ceo('GET', `/questions/${q.id}`))).toMatchObject({ rowVersion: 2 }) // yalnız görünürlük değişimi artırdı
    expect(w.env.auditRows("action='addComment' AND result='ok'")).toHaveLength(3)
    const ro = await w.agent('reader', ['read'])
    expect((await ro.req('POST', `/questions/${q.id}/comments`, { body: { text: 'x' } })).statusCode).toBe(403)
  })
})

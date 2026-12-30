import { afterEach, describe, expect, it } from 'vitest'
import { problem } from '../work/env.js'
import { body, etagOf, idemKey, recEnv, type Json, type RecEnv } from '../records/env.js'

// T-22 uçtan uca senaryolar (KA-4, KA-5, KA-6 sunucu yarısı, KA-8, KA-10, KA-13, KA-15):
// soru → karar → spec → kapılar → imza → işler açılır → revize → imza düşer → işler engellenir → yeniden imza.

let w: RecEnv
afterEach(async () => w?.close())

const row = (table: string, where: string, ...args: unknown[]) => w.env.db.prepare(`SELECT * FROM ${table} WHERE ${where}`).get(...args) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const issueRow = (id: string) => w.env.db.prepare('SELECT status, blocked_by_spec_id b, blocked_prev_status p FROM issue WHERE id = ?').get(id) as { status: string; b: string | null; p: string | null }
const BODY = '## Amaç\n\nUçtan uca.\n\n## Kabul ölçütleri\n\n1. KA-1'

describe('T-22 yaşam döngüsü: soru → karar → spec → imza → işler → revize → imza düşer', () => {
  it('KA-13/KA-4/KA-5/KA-6/KA-15: ajan sorar, CEO cevaplar, karar kabulü, spec, kapılar, imza, işler açılır, revize, işler engellenir, yeniden imza; zincir geçerli', async () => {
    w = await recEnv()
    const p = await w.project('LC')
    const asker = await w.agent('analyst', ['read', 'write:questions', 'write:specs', 'write:issues'])
    const critic = await w.agent('agency-gate', ['read', 'gate:spec-critic', 'gate:appsec'])
    const appsec = critic

    // 1) Ajan soru açar (KA-13): CEO Sorular kutusuna düşer.
    const q = await asker.req('POST', '/questions', { body: { projectId: p.id, title: 'Hangi yöntem?', body: 'Bağlam', options: [{ label: 'A', pros: 'p', cons: 'c' }, { label: 'B', pros: 'p', cons: 'c' }] }, headers: { 'idempotency-key': idemKey() } })
    expect(q.statusCode, q.body).toBe(201)
    const qid = body(q).id as string
    expect(body(await w.ceo('GET', '/questions?f.status=open')).items.map((x: Json) => x.id)).toContain(qid)
    expect(body(await w.ceo('GET', '/counters')).questions).toBe(1)
    expect(w.env.auditRows("action='createQuestion'")[0]).toMatchObject({ actor_id: 'analyst', via: 'rest' })

    // 2) CEO cevaplar → karar (proposed) → kabul (WebAuthn) → spec (lane 2: kapılar spec-critic + appsec).
    const detail = await w.ceo('GET', `/questions/${qid}`)
    const optA = (body(detail).options as Json[])[0]!.id
    const ans = await w.ceoMatch('POST', `/questions/${qid}/answer`, etagOf(detail), { optionId: optA })
    expect(ans.statusCode, ans.body).toBe(200)
    const since = body(await asker.req('GET', '/answers?since=0'))
    expect(since.items).toHaveLength(1)
    const dec = await w.ceoMatch('POST', `/questions/${qid}:to-decision`, etagOf(ans))
    expect(dec.statusCode, dec.body).toBe(201)
    const d = body(dec)
    expect(d.status).toBe('proposed')
    const chosen = (d.options as Json[])[0]!.id
    const sig = await w.signedFor({ subjectType: 'decision', subjectId: d.id, bind: { action: 'accept', optionId: chosen } })
    expect((await w.ceoMatch('POST', `/decisions/${d.id}:accept`, etagOf(dec), { optionId: chosen, ...sig })).statusCode).toBe(200)
    const sp = await asker.req('POST', `/decisions/${d.id}:create-spec`, { body: { lane: 2, title: 'Yaşam döngüsü', body: BODY }, headers: { 'idempotency-key': idemKey() } })
    expect(sp.statusCode, sp.body).toBe(201)
    const spec = body(sp)
    expect(spec).toMatchObject({ status: 'draft', versionN: 1 })

    // 3) İmzasız spec'e bağlı işler: backlog serbest, başlangıç durumu `blocked` doğar (K-3); KA-4: başlatma yolları reddedilir.
    const mk = (status: string) => asker.req('POST', '/issues', { body: { projectId: p.id, title: `iş ${status}`, specRef: spec.id, status }, headers: { 'idempotency-key': idemKey() } })
    const bl = body(await mk('backlog'))
    const td = body(await mk('todo'))
    const dg = body(await mk('doing'))
    expect([bl.status, td.status, dg.status]).toEqual(['backlog', 'blocked', 'blocked'])
    expect(td.blockedBy).toEqual([spec.key])
    const todoState = p.states.find((s) => s.slug === 'todo')!.id
    const move = await asker.req('POST', `/issues/${bl.id}:move`, { body: { status: 'doing' }, headers: { 'if-match': etagOf(await w.ceo('GET', `/issues/${bl.id}`)) } })
    expect([move.statusCode, problem(move).code, problem(move).subcode]).toEqual([409, 'rule_violation', 'spec_unsigned'])
    const patch = await w.ceoMatch('PATCH', `/issues/${bl.id}`, etagOf(await w.ceo('GET', `/issues/${bl.id}`)), { stateId: todoState })
    expect([patch.statusCode, problem(patch).subcode]).toEqual([409, 'spec_unsigned'])
    const bulk = await w.ceo('POST', '/issues:bulk', { body: { ids: [bl.id], patch: { stateId: p.states.find((s) => s.slug === 'doing')!.id }, ifVersions: { [bl.id]: 1 } } })
    expect(bulk.statusCode, bulk.body).toBe(200)
    expect(body(bulk).changed).toBe(0)
    expect(w.env.db.prepare("SELECT COUNT(*) c FROM audit_event WHERE result='denied' AND payload_json LIKE '%spec_unsigned%'").get()).toMatchObject({ c: 3 })
    expect(() => w.env.db.prepare("UPDATE issue SET status='doing' WHERE id = ?").run(bl.id)).toThrow() // TR-6

    // 4) Gönder, kapılar, imza (K-5): bağlı işler önceki durumlarına döner.
    // spec-0043 AC-5: açık bağımlılık imzanın `doing`'e döndürmesini engellemez.
    const prior = body(await mk('backlog'))
    expect((await w.ceo('POST', `/issues/${dg.id}/relations`, { body: { targetId: prior.id, type: 'blocked_by' } })).statusCode).toBe(201)
    expect((await w.ceoMatch('POST', `/specs/${spec.id}:submit`, (await w.getSpec(spec.id)).etag)).statusCode).toBe(200)
    expect((await w.gate(critic, spec.id, 'spec-critic')).statusCode).toBe(200)
    expect((await w.getSpec(spec.id)).spec.status).toBe('review')
    expect((await w.gate(appsec, spec.id, 'appsec')).statusCode).toBe(200)
    expect((await w.getSpec(spec.id)).spec.status).toBe('awaiting_signature')
    const signed = await w.sign(spec.id)
    expect(signed.statusCode, signed.body).toBe(200)
    expect(issueRow(td.id)).toEqual({ status: 'todo', b: null, p: null })
    expect(issueRow(dg.id)).toEqual({ status: 'doing', b: null, p: null })
    expect(issueRow(bl.id).status).toBe('backlog')
    expect(body(await w.ceo('GET', `/issues/${dg.id}`)).openDependencies).toEqual({ keys: [prior.key], hidden: 0 })
    const moved = await asker.req('POST', `/issues/${bl.id}:move`, { body: { status: 'doing' }, headers: { 'if-match': etagOf(await w.ceo('GET', `/issues/${bl.id}`)) } })
    expect(moved.statusCode, moved.body).toBe(200)

    // 5) Revize (KA-5): imza düşer, kapılar pending, işler engellenir; imza 409 (n+1 kapıları bitmeden aşama `review`).
    const cur = await w.getSpec(spec.id)
    const rev = await w.ceoMatch('POST', `/specs/${spec.id}/versions`, cur.etag, { body: `${BODY}\n\nEk madde.`, note: 'kapsam genişledi' })
    expect(rev.statusCode, rev.body).toBe(201)
    const s2 = (await w.getSpec(spec.id)).spec
    expect(s2).toMatchObject({ status: 'review', versionN: 2, signature: null })
    expect(s2.gates.filter((g: Json) => g.status === 'pending')).toHaveLength(2)
    for (const id of [bl.id, td.id, dg.id]) expect(issueRow(id)).toMatchObject({ status: 'blocked', b: spec.id })
    expect(row('signature', 'version_n = 1').revoked_reason).toBe('kapsam genişledi')
    const early = await w.ceoMatch('POST', `/specs/${spec.id}/sign`, s2 && (await w.getSpec(spec.id)).etag, { versionN: 2, bodyHash: s2.bodyHash, nonce: 'n'.repeat(22), assertion: w.auth.assertion('AAAA') })
    expect([early.statusCode, problem(early).code, problem(early).subcode]).toEqual([409, 'rule_violation', 'wrong_stage']) // KA-5 (R2.1): revize sonrası aşama `review`; canSign önce wrong_stage döner
    expect(() => w.env.db.prepare("UPDATE spec_version SET body = 'x' WHERE spec_id = ? AND n = 1").run(spec.id)).toThrow() // TR-4

    // 6) Yeniden: n+1 kapıları, yeni imza → işler yine döner (önceki durum saklıydı).
    await w.gate(critic, spec.id, 'spec-critic', 2)
    await w.gate(appsec, spec.id, 'appsec', 2)
    expect((await w.sign(spec.id)).statusCode).toBe(200)
    expect(issueRow(td.id).status).toBe('todo')
    expect(issueRow(bl.id).status).toBe('doing')

    // 7) Denetim: zincir geçerli, her başarılı eylem `ok`, redler `denied` (KA-15).
    expect(body(await w.ceo('GET', '/audit/verify'))).toMatchObject({ ok: true })
    expect(w.env.auditRows("action='signSpec' AND result='ok'")).toHaveLength(2)
    expect(w.env.auditRows("action='reviseSpec' AND result='ok'")).toHaveLength(1)
    expect(w.env.auditRows("action='passGate' AND result='ok'")).toHaveLength(4)
  })
})

describe('T-22 KA-8 / KA-10 uçtan uca: değişiklik isteği, ret, bayat onay', () => {
  it('imza onayının reddi → changes_requested (geri dönüşlü, revize edilebilir); :reject kalıcı; bekleyen onay kapanınca decide 409 approval_stale', async () => {
    w = await recEnv()
    const p = await w.project('RJ')
    const { spec } = await w.spec(p.id, 1)
    await w.submit(spec.id)
    const ap = w.env.db.prepare("SELECT id, version FROM approval WHERE spec_id = ? AND status='pending'").get(spec.id) as { id: string; version: number }
    const rej = await w.ceoMatch('POST', `/approvals/${ap.id}/decide`, `W/"${ap.id}:${ap.version}"`, { decision: 'rejected', note: 'kapsam dar' })
    expect(rej.statusCode, rej.body).toBe(200)
    expect((await w.getSpec(spec.id)).spec.status).toBe('changes_requested')
    expect(w.env.auditRows("action='requestSpecChange' AND result='ok'")).toHaveLength(1)
    const noReason = await w.ceoMatch('POST', `/specs/${spec.id}:reject`, (await w.getSpec(spec.id)).etag, { reason: '', confirm: true })
    expect(noReason.statusCode).toBe(422)
    const perm = await w.ceoMatch('POST', `/specs/${spec.id}:reject`, (await w.getSpec(spec.id)).etag, { reason: 'vazgeçildi', confirm: true })
    expect(perm.statusCode, perm.body).toBe(200)
    expect((await w.getSpec(spec.id)).spec.status).toBe('rejected')
    const stale = await w.ceoMatch('POST', `/approvals/${ap.id}/decide`, `W/"${ap.id}:${(row('approval', 'id = ?', ap.id).version as number)}"`, { decision: 'approved', note: 'x', versionN: 1, bodyHash: 'a'.repeat(64), nonce: 'n'.repeat(22), assertion: w.auth.assertion('AAAA') })
    expect([stale.statusCode, problem(stale).subcode ?? problem(stale).code]).toEqual([409, 'approval_stale'])
  })
})

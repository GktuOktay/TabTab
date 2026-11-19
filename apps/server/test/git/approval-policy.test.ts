import { afterEach, describe, expect, it } from 'vitest'
import { POLICY_KINDS, POLICY_MODES } from '@tabtab/domain'
import { PolicyKind, PolicyMode } from '@tabtab/api-contract'
import { loadMigrationBundle } from '../../src/db/migrate.js'
import { call } from '../mcp/env.js'
import { body, etagOf, idemKey, problem } from '../work/env.js'
import { gitEnv, type GitEnv } from './helpers.js'

// WP-14 (F-111; ADR-0008): onay politikaları. CEO oturumuyla (passkey isteğe bağlı) değiştirir; ajan yalnız okur; alt sınır gevşetilemez; kip karar yolunu belirler.

let w: GitEnv
afterEach(async () => w?.close())

async function setup() {
  w = await gitEnv()
  const p = await w.project('SR')
  const repo = w.repo('sr', ['ilk'])
  expect((await w.ceo('PUT', `/projects/${p.id}/git`, { body: { repoPath: repo } })).statusCode).toBe(200)
  const ag = await w.agent('devops', ['read', 'write:approvals'])
  const request = (input: Record<string, unknown>) => ag.req('POST', `/projects/${p.id}/git/actions`, { body: input, headers: { 'idempotency-key': idemKey() } })
  /** CEO oturumuyla politika değiştirir (`project` verilirse geçersiz kılma; `mode: null` kaldırır). */
  const setPolicy = (kind: string, mode: string | null, project?: string) => w.ceo('PUT', `/approval-policies/${kind}`, { body: { mode, ...(project ? { project } : {}) } })
  /** Aynısı, isteğe bağlı passkey assertion'ıyla. */
  const setPolicyPasskey = async (kind: string, mode: string | null, project?: string) => {
    const s = await w.signedFor({ subjectType: 'policy', subjectId: `${project ?? '*'}:${kind}`, bind: { policyMode: mode ?? 'inherit' } })
    return w.ceo('PUT', `/approval-policies/${kind}`, { body: { mode, ...(project ? { project } : {}), ...s } })
  }
  const decideWithPasskey = async (id: string, decision: 'approved' | 'rejected', note?: string) => {
    const cur = await w.ceo('GET', `/approvals/${id}`)
    const s = await w.signedFor({ subjectType: 'approval', subjectId: id, bind: { decision } })
    return w.ceoMatch('POST', `/approvals/${id}/decide`, etagOf(cur), { decision, ...(note ? { note } : {}), ...s })
  }
  const decideSession = async (id: string, decision: 'approved' | 'rejected', note?: string) => {
    const cur = await w.ceo('GET', `/approvals/${id}`)
    return w.ceoMatch('POST', `/approvals/${id}/decide`, etagOf(cur), { decision, ...(note ? { note } : {}) })
  }
  return { p, ag, request, setPolicy, setPolicyPasskey, decideWithPasskey, decideSession }
}

type Item = { kind: string; mode: string; source: string; defaultMode: string; floor: string; immutable: boolean; globalMode: string | null; projectMode: string | null }
const items = (r: { json(): unknown }): Item[] => (r.json() as { items: Item[] }).items

describe('WP-14 onay politikaları: okuma, kayıt, yapı', () => {
  it('sözleşme ve domain aynı tür/kip listesini taşır; migration 12xx aralığında ve tablo var (numara bağımsız)', async () => {
    expect([...PolicyKind.options]).toEqual([...POLICY_KINDS])
    expect([...PolicyMode.options]).toEqual([...POLICY_MODES])
    const { p } = await setup()
    void p
    const tags = loadMigrationBundle().entries.map((e) => e.tag)
    expect(tags.some((t) => /^12\d\d_approval_policy$/.test(t))).toBe(true)
    expect(w.env.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='approval_policy'").get()).toEqual({ name: 'approval_policy' })
  })

  it('CEO ve ajan listeyi okur: varsayılanlar, alt sınır ve "değiştirilemez" işareti; ajan salt okur', async () => {
    const { ag } = await setup()
    for (const who of [await w.ceo('GET', '/approval-policies'), await ag.req('GET', '/approval-policies')]) {
      expect(who.statusCode, who.body).toBe(200)
      const it = items(who)
      expect(it.map((x) => x.kind)).toEqual([...POLICY_KINDS])
      expect(it.find((x) => x.kind === 'git_tag')).toMatchObject({ mode: 'session', source: 'default', floor: 'auto', immutable: false })
      for (const k of ['spec_sign', 'money', 'permanent_delete']) expect(it.find((x) => x.kind === k)).toMatchObject({ mode: 'session', floor: 'session', immutable: false })
      expect(it.every((x) => x.mode !== 'webauthn')).toBe(true) // passkey hiçbir yerde varsayılan/zorunlu değil
    }
  })

  it('MCP get_approval_policy salt okur; değiştiren araç yok', async () => {
    const { p, setPolicy } = await setup()
    expect((await setPolicy('git_tag', 'session')).statusCode).toBe(200)
    const a = await w.agent('mcp-pol', ['read'])
    const c = await w.client(a.token)
    const r = await call(c, 'get_approval_policy', { project: p.id })
    expect(r.isError, r.text).toBe(false)
    expect(r.s.items.find((x: { kind: string }) => x.kind === 'git_tag')).toMatchObject({ mode: 'session', source: 'global', immutable: false })
    const tools = (await (await w.client(a.token)).listTools()).tools.map((t) => t.name)
    expect(tools.filter((n) => /polic/.test(n))).toEqual(['get_approval_policy'])
  })
})

describe('WP-14: yalnız CEO değiştirir; alt sınır gevşetilemez', () => {
  it('CEO git etiketini otomatiğe indirir (oturumla): denetlenir, çapalanır, listede görünür', async () => {
    const { setPolicy } = await setup()
    const r = await setPolicy('git_tag', 'auto')
    expect(r.statusCode, r.body).toBe(200)
    expect(items(r).find((x) => x.kind === 'git_tag')).toMatchObject({ mode: 'auto', source: 'global', globalMode: 'auto', defaultMode: 'session' })
    const rows = w.env.auditRows("action = 'setApprovalPolicy'")
    expect(rows).toHaveLength(1)
    expect(w.env.db.prepare("SELECT COUNT(*) c FROM audit_event WHERE action = 'setApprovalPolicy' AND result = 'ok'").get()).toEqual({ c: 1 })
    expect((await w.ceo('GET', '/audit/verify')).json()).toMatchObject({ ok: true })
  })

  it('ajan politikayı değiştiremez: 403 agent_not_allowed; politika aynı kalır', async () => {
    const { ag } = await setup()
    const wide = await w.agent('wide', ['read', 'write:approvals', 'write:issues', 'write:docs', 'write:specs', 'write:comments', 'write:questions'])
    for (const who of [ag, wide]) {
      const r = await who.req('PUT', '/approval-policies/git_tag', { body: { mode: 'auto', nonce: 'x'.repeat(24), assertion: {} } })
      expect([r.statusCode, problem(r).code]).toEqual([403, 'agent_not_allowed'])
    }
    expect(items(await w.ceo('GET', '/approval-policies')).find((x) => x.kind === 'git_tag')).toMatchObject({ mode: 'session', source: 'default' })
    expect(w.env.auditRows("action = 'setApprovalPolicy'").filter((r: { result?: string }) => r.result !== 'denied')).toHaveLength(0)
  })

  it('CEO oturumu yeter (assertion yok → 200, denetimde authMethod=session); isteğe bağlı assertion doğrulanır: başka kipe bağlıysa 422 assertion_invalid', async () => {
    const { setPolicy, setPolicyPasskey } = await setup()
    const none = await w.ceo('PUT', '/approval-policies/git_tag', { body: { mode: 'auto' } })
    expect(none.statusCode, none.body).toBe(200)
    expect(JSON.parse(w.env.auditRows("action = 'setApprovalPolicy' AND result = 'ok'")[0]!.payload_json)).toMatchObject({ authMethod: 'session' })
    const s = await w.signedFor({ subjectType: 'policy', subjectId: '*:git_tag', bind: { policyMode: 'session' } })
    const swapped = await w.ceo('PUT', '/approval-policies/git_tag', { body: { mode: 'auto', ...s } }) // session için alınan imza auto'ya uymaz
    expect([swapped.statusCode, problem(swapped).code]).toEqual([422, 'assertion_invalid'])
    expect(items(await w.ceo('GET', '/approval-policies')).find((x) => x.kind === 'git_tag')).toMatchObject({ mode: 'auto' })
    expect((await setPolicy('git_tag', 'session')).statusCode).toBe(200)
    const viaPasskey = await setPolicyPasskey('git_tag', 'webauthn')
    expect(viaPasskey.statusCode, viaPasskey.body).toBe(200)
    expect(JSON.parse(w.env.auditRows("action = 'setApprovalPolicy' AND result = 'ok'").at(-1)!.payload_json)).toMatchObject({ authMethod: 'passkey', credentialId: expect.any(String) })
  })

  it('alt sınır: para, kalıcı silme, spec imzası otomatiğe inemez; push/merge/deploy otomatiğe inemez (422 below_floor); session/webauthn serbest', async () => {
    const { setPolicy } = await setup()
    for (const [kind, mode] of [['money', 'auto'], ['permanent_delete', 'auto'], ['spec_sign', 'auto'], ['git_push', 'auto'], ['git_merge', 'auto'], ['deploy', 'auto']] as const) {
      const r = await setPolicy(kind, mode)
      expect([r.statusCode, problem(r).code, problem(r).errors?.[0]], `${kind}→${mode}`).toEqual([422, 'validation_failed', { path: 'mode', message: 'below_floor' }])
    }
    expect((await setPolicy('git_push', 'session')).statusCode).toBe(200)
    expect((await setPolicy('spec_sign', 'webauthn')).statusCode).toBe(200) // isteğe bağlı ek sıkılık
    expect(items(await w.ceo('GET', '/approval-policies')).find((x) => x.kind === 'money')).toMatchObject({ mode: 'session', source: 'default' })
  })

  it('bilinmeyen tür 404; genel ayar kaldırılamaz (mode null + proje yok) 422; bilinmeyen proje 404', async () => {
    const { setPolicy } = await setup()
    expect((await setPolicy('nope', 'session')).statusCode).toBe(404)
    const r = await w.ceo('PUT', '/approval-policies/git_tag', { body: { mode: null } })
    expect(r.statusCode).toBe(422)
    expect((await w.ceo('PUT', '/approval-policies/nope', { body: { mode: 'session', nonce: 'x'.repeat(24), assertion: {} } })).statusCode).toBe(404)
  })
})

describe('WP-14: politika karar yolunu belirler', () => {
  it('varsayılan oturum onayı: ajan ister → onay authMode=session → CEO passkey OLMADAN onaylar → yürütücü bir kez çalışır; politika webauthn ise passkey şart', async () => {
    const { ag, request, setPolicy, decideSession, p } = await setup()
    // opsiyonel sıkılık: etiket passkey ister
    expect((await setPolicy('git_tag', 'webauthn')).statusCode).toBe(200)
    const before = body(await request({ kind: 'tag', tag: 'v0.9.0' }))
    expect(body(await w.ceo('GET', `/approvals/${before.approvalId}`))).toMatchObject({ authMode: 'webauthn' })
    const refused = await decideSession(before.approvalId, 'approved')
    expect([refused.statusCode, problem(refused).code]).toEqual([403, 'webauthn_required'])
    expect(w.exec.calls).toHaveLength(0)

    expect((await setPolicy('git_tag', 'session')).statusCode).toBe(200)
    const r = await request({ kind: 'tag', tag: 'v1.0.0' })
    expect(r.statusCode, r.body).toBe(201)
    const { approvalId, actionId } = body(r)
    expect(body(await w.ceo('GET', `/approvals/${approvalId}`))).toMatchObject({ status: 'pending', type: 'push', authMode: 'session' })
    // ajan karar veremez
    const agDec = await ag.req('POST', `/approvals/${approvalId}/decide`, { body: { decision: 'approved' }, headers: { 'if-match': etagOf(await w.ceo('GET', `/approvals/${approvalId}`)) } })
    expect([agDec.statusCode, problem(agDec).code]).toEqual([403, 'agent_not_allowed'])
    expect(w.exec.calls).toHaveLength(0)

    const ok = await decideSession(approvalId, 'approved', 'olur')
    expect(ok.statusCode, ok.body).toBe(200)
    expect(w.exec.calls).toEqual([{ actionId, kind: 'tag', params: { tag: 'v1.0.0' }, repoPath: expect.stringContaining('sr') }])
    const row = w.env.db.prepare('SELECT status, decided_by, assertion_json, auth_mode FROM approval WHERE id = ?').get(approvalId)
    expect(row).toEqual({ status: 'approved', decided_by: 'ceo', assertion_json: null, auth_mode: 'session' })
    expect(w.env.db.prepare("SELECT json_extract(payload_json,'$.authMode') m FROM audit_event WHERE action = 'decideApproval' ORDER BY seq DESC LIMIT 1").get()).toEqual({ m: 'session' })
    expect(body<{ items: Array<{ status: string }> }>(await w.ceo('GET', `/projects/${p.id}/git/actions`)).items.find((a) => a.status === 'succeeded')).toBeTruthy()

    // push varsayılanı da oturum onayı; agent yine karar veremez
    const push = body(await request({ kind: 'push', branch: 'main' }))
    expect(body(await w.ceo('GET', `/approvals/${push.approvalId}`))).toMatchObject({ authMode: 'session' })
    expect(w.exec.calls).toHaveLength(1)
  })

  it('oturum onayında ret de passkey istemez ve yürütücü çalışmaz; politika sonradan sıkılaşsa da açık onay kendi kipini korur', async () => {
    const { request, setPolicy, decideSession } = await setup()
    await setPolicy('git_tag', 'session')
    const a = body(await request({ kind: 'tag', tag: 'v3.0.0' }))
    await setPolicy('git_tag', 'webauthn')
    const rej = await decideSession(a.approvalId, 'rejected', 'şimdi değil')
    expect(rej.statusCode, rej.body).toBe(200)
    expect(w.exec.calls).toHaveLength(0)
  })

  it('proje geçersiz kılması genel ayarın önüne geçer; "devral" geçersiz kılmayı kaldırır', async () => {
    const { p, setPolicy, request } = await setup()
    await setPolicy('git_tag', 'session')
    const p2 = await w.project('OT')
    expect((await setPolicy('git_tag', 'webauthn', p.id)).statusCode).toBe(200)
    const forSr = items(await w.ceo('GET', `/approval-policies?project=${p.id}`)).find((x) => x.kind === 'git_tag')!
    expect(forSr).toMatchObject({ mode: 'webauthn', source: 'project', projectMode: 'webauthn', globalMode: 'session' })
    const forOt = items(await w.ceo('GET', `/approval-policies?project=${p2.id}`)).find((x) => x.kind === 'git_tag')!
    expect(forOt).toMatchObject({ mode: 'session', source: 'global', projectMode: null })
    const a = body(await request({ kind: 'tag', tag: 'v4.0.0' }))
    expect(body(await w.ceo('GET', `/approvals/${a.approvalId}`))).toMatchObject({ authMode: 'webauthn' })
    expect((await setPolicy('git_tag', null, p.id)).statusCode).toBe(200)
    expect(items(await w.ceo('GET', `/approval-policies?project=${p.id}`)).find((x) => x.kind === 'git_tag')).toMatchObject({ mode: 'session', source: 'global', projectMode: null })
    expect((await w.ceo('GET', '/approval-policies?project=01J9Z3K8M6Q4W2T7V5X1B0C8DE')).statusCode).toBe(404)
  })

  it('otomatik (etiket auto): onay anında approved (decided_by=policy), yürütücü çalışır, bekleyen onay ve bildirim doğmaz', async () => {
    const { p, request, setPolicy } = await setup()
    expect((await setPolicy('git_tag', 'auto')).statusCode).toBe(200)
    const r = await request({ kind: 'tag', tag: 'v5.0.0' })
    expect(r.statusCode, r.body).toBe(201)
    const { approvalId, actionId } = body(r)
    expect(body(r).authMode).toBe('auto')
    expect(w.exec.calls).toEqual([expect.objectContaining({ actionId, kind: 'tag', params: { tag: 'v5.0.0' } })])
    expect(body(await w.ceo('GET', `/approvals/${approvalId}`))).toMatchObject({ status: 'approved', authMode: 'auto', decision: { by: 'policy' } })
    expect(w.env.db.prepare("SELECT COUNT(*) c FROM notification WHERE title LIKE 'Onay bekliyor%'").get()).toEqual({ c: 0 })
    expect(body<{ items: Array<{ status: string }> }>(await w.ceo('GET', `/projects/${p.id}/git/actions`)).items[0]!.status).toBe('succeeded')
    // karar uçları artık 409 (zaten karara bağlı)
    const again = await w.ceoMatch('POST', `/approvals/${approvalId}/decide`, etagOf(await w.ceo('GET', `/approvals/${approvalId}`)), { decision: 'approved' })
    expect(again.statusCode).toBe(409)
    expect(w.exec.calls).toHaveLength(1)
  })

  it('MCP request_git_action auto politikada state=approved döner', async () => {
    const { p, setPolicy } = await setup()
    await setPolicy('git_tag', 'auto')
    const a = await w.agent('mcp-auto', ['read', 'write:approvals'])
    const c = await w.client(a.token)
    const r = await call(c, 'request_git_action', { projectId: p.id, kind: 'tag', tag: 'v6.0.0', idempotencyKey: idemKey() })
    expect(r.isError, r.text).toBe(false)
    expect(r.s).toMatchObject({ state: 'approved', authMode: 'auto' })
    expect(w.exec.calls).toHaveLength(1)
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { anchorsSpooled } from '../db/testdb.js'
import { ALL_SCOPES, mcpEnv, type McpEnv } from '../mcp/env.js'
import { body, etagOf, problem } from '../work/env.js'

// spec-0046 AC-2..AC-5, AC-9: imza kaynağı ayarı, kanıtı, retleri ve dönüşte açılan kartlar.
let m: McpEnv
afterEach(async () => m?.close())

type Source = 'tabtab' | 'git'
const url = (ref: string) => `/projects/${ref}/signature-source`
const put = (ref: string, source: Source, extra: Record<string, unknown> = {}) => m.ceo('PUT', url(ref), { body: { source, ...extra } })
const ok = async (ref: string, source: Source) => {
  const r = await put(ref, source)
  expect(r.statusCode, r.body).toBe(200)
  return r
}
const stored = (id: string) => (m.env.db.prepare('SELECT spec_signature_source AS s FROM project WHERE id = ?').get(id) as { s: Source }).s
const events = () => m.env.auditRows("action = 'setSignatureSource' AND result = 'ok'")
const payload = (i = -1) => JSON.parse(events().at(i)!.payload_json) as Record<string, unknown>
const cards = (specId: string) => m.count('approval', "spec_id = ? AND type = 'imza' AND status = 'pending'", specId)

/** Git bağlantısı satırı (gerçek depo gerekmez). */
const connect = (projectId: string) =>
  void m.env.db
    .prepare("INSERT INTO git_connection (id, project_id, repo_path, default_branch, mode, webhook_secret, is_product, created_at, updated_at, version) VALUES (?, ?, ?, 'main', 'poll', NULL, 0, 'x', 'x', 1)")
    .run(`gc-${projectId}`, projectId, `/tmp/repo-${projectId}`)

async function setup(code = 'SR') {
  m = await mcpEnv()
  const p = await m.project(code)
  connect(p.id)
  return p
}

/** Hazırlık adımı olmadan doğrudan imza isteği. */
const signNow = async (specId: string) => {
  const { spec, etag } = await m.getSpec(specId)
  return m.ceoMatch('POST', `/specs/${specId}/sign`, etag, { versionN: spec.versionN, bodyHash: spec.bodyHash })
}
const newSpec = async (projectId: string, lane: 1 | 3 = 1) => (await m.spec(projectId, lane)).spec as { id: string; key: string }
async function submitted(projectId: string) {
  const sp = await newSpec(projectId)
  const r = await m.submit(sp.id)
  expect(r.statusCode, r.body).toBe(200)
  return sp
}

describe('spec-0046 AC-2: ayarı CEO oturumu değiştirir', () => {
  it('git\'e geçiş ve dönüş: yanıt, satır ve çapalı olayın alanları', async () => {
    const p = await setup()
    const draft = await newSpec(p.id)
    await m.issue(p.id, { specRef: draft.id })
    const before = await m.ceo('GET', url(p.id))
    expect(before.statusCode, before.body).toBe(200)
    expect(body(before)).toEqual({ source: 'tabtab', pendingApprovals: 0, awaitingSpecs: 0, affectedIssues: 0 })

    const r = await ok(p.key, 'git')
    expect(body(r)).toMatchObject({ source: 'git' })
    expect(stored(p.id)).toBe('git')
    expect(events()).toHaveLength(1)
    expect(payload()).toMatchObject({ from: 'tabtab', to: 'git', authMethod: 'session', unsignedSpecs: 1, affectedIssues: 0 })
    await anchorsSpooled(m.env.db)
    expect(m.env.spool.entries.filter((e) => e.event_id === events()[0]!.id)).toHaveLength(1)

    await ok(p.id, 'tabtab')
    expect(stored(p.id)).toBe('tabtab')
    expect(payload()).toMatchObject({ from: 'git', to: 'tabtab', authMethod: 'session', openedApprovals: [], runningIssues: 0 })
  })

  it('ajan okuyamaz ve yazamaz (403), satır değişmez', async () => {
    const p = await setup()
    const a = await m.agent('dev', ALL_SCOPES)
    for (const r of [await a.req('GET', url(p.id)), await a.req('PUT', url(p.id), { body: { source: 'git' } }), await a.req('GET', '/specs?signatureSource=git')]) {
      expect([r.statusCode, problem(r).code], r.body).toEqual([403, 'agent_not_allowed'])
    }
    expect(stored(p.id)).toBe('tabtab')
    expect(events()).toHaveLength(0)
  })

  it('müşteri görünümünde iki uç da 404', async () => {
    const p = await setup()
    m.env.db.prepare('UPDATE session SET customer_view = 1').run()
    expect((await m.ceo('GET', url(p.id))).statusCode).toBe(404)
    expect((await put(p.id, 'git')).statusCode).toBe(404)
    expect(stored(p.id)).toBe('tabtab')
  })

  it('spec yanıtı alanı yalnız CEO oturumuna döner ve liste aynı adla süzülür', async () => {
    const p = await setup()
    const g = await m.project('GT')
    connect(g.id)
    await ok(g.id, 'git')
    const a = await newSpec(p.id)
    const b = await newSpec(g.id)
    expect((await m.getSpec(b.id)).spec.signatureSource).toBe('git')
    const ids = async (s: Source) => (body(await m.ceo('GET', `/specs?signatureSource=${s}`)).items as Array<{ id: string; signatureSource: Source }>).map((x) => [x.id, x.signatureSource])
    expect(await ids('git')).toEqual([[b.id, 'git']])
    expect(await ids('tabtab')).toEqual([[a.id, 'tabtab']])
    const ag = await m.agent('dev', ALL_SCOPES)
    expect(body(await ag.req('GET', `/specs/${b.id}`))).not.toHaveProperty('signatureSource')
    expect((body(await ag.req('GET', '/specs')).items as object[]).some((x) => 'signatureSource' in x)).toBe(false)
  })
})

describe('spec-0046 AC-3: passkey politikasında kanıt', () => {
  const proofFor = (subjectId: string, source: Source) => m.signedFor({ subjectType: 'signature_source', subjectId, bind: { signatureSource: source } })
  async function strict() {
    const p = await setup()
    expect((await m.ceo('PUT', '/approval-policies/spec_sign', { body: { mode: 'webauthn', project: p.id } })).statusCode).toBe(200)
    return p
  }
  const refused = async (ref: string, source: Source, proof: Record<string, unknown>, projectId: string, unchanged: Source) => {
    const r = await put(ref, source, proof)
    expect([r.statusCode, problem(r).code], r.body).toEqual([422, 'assertion_invalid'])
    expect(stored(projectId)).toBe(unchanged)
  }

  it('passkey\'siz istek reddedilir; proje koduyla alınan kanıt kimlikle kabul edilir', async () => {
    const p = await strict()
    const no = await put(p.id, 'git')
    expect([no.statusCode, problem(no).code], no.body).toEqual([403, 'webauthn_required'])
    expect(stored(p.id)).toBe('tabtab')
    const r = await put(p.id, 'git', await proofFor(p.key, 'git'))
    expect(r.statusCode, r.body).toBe(200)
    expect(stored(p.id)).toBe('git')
    expect(payload()).toMatchObject({ authMethod: 'passkey', credentialId: expect.any(String) })
  })

  it('başka proje, başka hedef değer, başka tür ya da başka güncel değer için üretilen kanıt geçmez', async () => {
    const p = await strict()
    const other = await m.project('OT')
    connect(other.id)
    await refused(p.id, 'git', await proofFor(other.id, 'git'), p.id, 'tabtab')
    await refused(p.id, 'git', await proofFor(p.id, 'tabtab'), p.id, 'tabtab')
    await refused(p.id, 'git', await m.signedFor({ subjectType: 'policy', subjectId: `${p.id}:spec_sign`, bind: { policyMode: 'session' } }), p.id, 'tabtab')
    // Kanıt güncel değere de bağlıdır: `git` iken alınan `git` kanıtı, `tabtab`a dönüldükten sonra geçmez.
    expect((await put(p.id, 'git', await proofFor(p.id, 'git'))).statusCode).toBe(200)
    const stale = await proofFor(p.id, 'git')
    expect((await put(p.id, 'tabtab', await proofFor(p.id, 'tabtab'))).statusCode).toBe(200)
    await refused(p.id, 'git', stale, p.id, 'tabtab')
  })

  it('kullanılmış nonce ikinci kez geçmez', async () => {
    const p = await strict()
    const once = await proofFor(p.id, 'git')
    expect((await put(p.id, 'git', once)).statusCode).toBe(200)
    expect((await put(p.id, 'tabtab', await proofFor(p.id, 'tabtab'))).statusCode).toBe(200)
    await refused(p.id, 'git', once, p.id, 'tabtab')
  })
})

describe('spec-0046 AC-4: retler yazmadan önce', () => {
  const expect409 = async (ref: string, source: Source, subcode: string, projectId: string, unchanged: Source) => {
    const before = m.count('audit_event', "result = 'ok'")
    const r = await put(ref, source)
    expect([r.statusCode, problem(r).subcode], r.body).toEqual([409, subcode])
    expect(stored(projectId)).toBe(unchanged)
    expect(m.count('audit_event', "result = 'ok'")).toBe(before)
  }

  it('bekleyen imza onayı, eksik git bağlantısı ve arşivli proje ayrı ayrı 409 alır', async () => {
    const p = await setup()
    await submitted(p.id)
    await expect409(p.id, 'git', 'signature_source_pending', p.id, 'tabtab')
    const bare = await m.project('NG')
    await expect409(bare.id, 'git', 'git_not_connected', bare.id, 'tabtab')
    const arch = await m.project('AR')
    connect(arch.id)
    m.env.db.prepare("UPDATE project SET archived_at = 'x' WHERE id = ?").run(arch.id)
    await expect409(arch.id, 'git', 'project_archived', arch.id, 'tabtab')
    m.env.db.prepare("UPDATE project SET spec_signature_source = 'git' WHERE id = ?").run(arch.id)
    await expect409(arch.id, 'tabtab', 'project_archived', arch.id, 'git')
  })

  it('aynı değere PUT, bekleyen onay olsa da 200 döner ve olay üretmez', async () => {
    const p = await setup()
    await submitted(p.id)
    const r = await ok(p.id, 'tabtab')
    expect(body(r)).toMatchObject({ source: 'tabtab', pendingApprovals: 1, awaitingSpecs: 1 })
    expect(events()).toHaveLength(0)
  })

  it.each(['submit', 'sign'] as const)('geçişle eş zamanlı %s: git projesinde bekleyen kart ya da geçişten sonra imza kalmaz', async (what) => {
    const p = await setup()
    const sp = what === 'sign' ? await submitted(p.id) : await newSpec(p.id)
    if (what === 'sign') m.env.db.prepare("UPDATE approval SET status = 'rejected' WHERE spec_id = ?").run(sp.id)
    const [sw] = await Promise.all([put(p.id, 'git'), what === 'sign' ? signNow(sp.id) : m.submit(sp.id)])
    if (stored(p.id) === 'git') {
      expect(cards(sp.id)).toBe(0)
      const signedAfter = m.count('audit_event', "action = 'signSpec' AND result = 'ok' AND seq > (SELECT seq FROM audit_event WHERE action = 'setSignatureSource' AND result = 'ok')")
      expect(signedAfter).toBe(0)
    } else expect(sw.statusCode).toBe(409)
  })

  it('bağlantı kaldırılınca ayar git kalır; tabtab\'a dönüş çalışır', async () => {
    const p = await setup()
    await ok(p.id, 'git')
    const del = await m.ceo('DELETE', `/projects/${p.id}/git`)
    expect(del.statusCode, del.body).toBeLessThan(300)
    expect(stored(p.id)).toBe('git')
    await ok(p.id, 'tabtab')
    expect(stored(p.id)).toBe('tabtab')
  })
})

describe('spec-0046 AC-5: git kipinde kart açılmaz, imza alınmaz', () => {
  it('sunma, üç kapı, revize ve lane değiştirme kart açmaz', async () => {
    const p = await setup()
    await ok(p.id, 'git')
    const sp = await newSpec(p.id, 3)
    expect((await m.submit(sp.id)).statusCode).toBe(200)
    const gater = await m.legacyAgent('gater', ['read', 'gate:spec-critic', 'gate:appsec', 'gate:architecture-board'])
    const passAll = async (n: number) => {
      for (const g of ['spec-critic', 'appsec', 'architecture-board']) {
        const r = await m.gate(gater, sp.id, g, n)
        expect(r.statusCode, r.body).toBe(200)
      }
    }
    await passAll(1)
    expect((await m.getSpec(sp.id)).spec.status).toBe('awaiting_signature')
    const rev = await m.ceoMatch('POST', `/specs/${sp.id}/versions`, (await m.getSpec(sp.id)).etag, { body: 'Yeni gövde', note: 'v2' })
    expect(rev.statusCode, rev.body).toBe(201)
    await passAll(2)
    expect((await m.getSpec(sp.id)).spec.status).toBe('awaiting_signature')
    // Lane değiştirme: zorunlu kapısı kalmamış spec (satırlar doğrudan kaldırılır) imza bekler duruma geçer.
    const down = await newSpec(p.id, 3)
    expect((await m.submit(down.id)).statusCode).toBe(200)
    m.env.db.prepare('DELETE FROM spec_gate WHERE spec_id = ?').run(down.id)
    const lane = await m.ceoMatch('PATCH', `/specs/${down.id}/lane`, (await m.getSpec(down.id)).etag, { lane: 1 })
    expect(lane.statusCode, lane.body).toBe(200)
    expect((await m.getSpec(down.id)).spec.status).toBe('awaiting_signature')
    expect(m.count('approval', 'spec_id = ?', down.id)).toBe(0)
    expect(m.count('approval', 'spec_id = ?', sp.id)).toBe(0)
  })

  const gitRefused = (r: { statusCode: number; json(): unknown; body: string }) => expect([r.statusCode, (r.json() as { subcode?: string }).subcode], r.body).toEqual([409, 'signature_source_git'])

  it('imza hazırlığı ve imzalama 409; imza satırı oluşmaz', async () => {
    const p = await setup()
    await ok(p.id, 'git')
    const sp = await submitted(p.id)
    gitRefused(await m.ceo('POST', '/sign/options', { body: { subjectType: 'spec', subjectId: sp.id, versionN: 1 } }))
    gitRefused(await signNow(sp.id))
    expect(m.count('signature', 'spec_id = ?', sp.id)).toBe(0)
    expect((await m.getSpec(sp.id)).spec.status).toBe('awaiting_signature')
  })

  it.each(['approved', 'rejected'] as const)('doğrudan yazılmış bekleyen imza onayında karar (%s) ve hazırlık 409', async (decision) => {
    const p = await setup()
    const sp = await submitted(p.id)
    // Ayar ucu bekleyen onayla geçişi reddeder: durum doğrudan yazılarak kurulur.
    m.env.db.prepare("UPDATE project SET spec_signature_source = 'git' WHERE id = ?").run(p.id)
    const ap = m.env.db.prepare("SELECT id FROM approval WHERE spec_id = ? AND type = 'imza'").get(sp.id) as { id: string }
    const spec = (await m.getSpec(sp.id)).spec as { versionN: number; bodyHash: string }
    gitRefused(await m.ceo('POST', '/sign/options', { body: { subjectType: 'approval', subjectId: ap.id } }))
    const cur = await m.ceo('GET', `/approvals/${ap.id}`)
    gitRefused(await m.ceoMatch('POST', `/approvals/${ap.id}/decide`, etagOf(cur), { decision, note: 'not', versionN: spec.versionN, bodyHash: spec.bodyHash }))
    expect(m.count('approval', "id = ? AND status = 'pending'", ap.id)).toBe(1)
    expect(m.count('signature', 'spec_id = ?', sp.id)).toBe(0)
  })
})

describe('spec-0046 AC-9: git\'ten tabtab\'a dönüş', () => {
  it('imza bekleyen arşivsiz her spec için kart açılır; süren iş yerinde kalır, imzadan sonra ilerler', async () => {
    const p = await setup()
    // Geçerli eski imza: kipten önce imzalanmış spec.
    const old = await submitted(p.id)
    expect((await m.sign(old.id)).statusCode).toBe(200)
    await ok(p.id, 'git')
    const a = await submitted(p.id)
    const b = await submitted(p.id)
    const archived = await submitted(p.id)
    m.env.db.prepare("UPDATE spec SET archived_at = 'x' WHERE id = ?").run(archived.id)
    const issue = await m.issue(p.id, { specRef: a.id, status: 'todo' })
    const onOld = await m.issue(p.id, { specRef: old.id, status: 'todo' })

    const before = body(await m.ceo('GET', url(p.id)))
    expect(before).toEqual({ source: 'git', pendingApprovals: 0, awaitingSpecs: 2, affectedIssues: 1 })
    await ok(p.id, 'tabtab')
    expect([cards(a.id), cards(b.id), cards(archived.id), cards(old.id)]).toEqual([1, 1, 0, 0])
    expect(payload()).toMatchObject({ runningIssues: before.affectedIssues })
    expect(payload().openedApprovals).toHaveLength(before.awaitingSpecs as number)
    expect(body(await m.ceo('GET', url(p.id)))).toEqual({ source: 'tabtab', pendingApprovals: 2, awaitingSpecs: 2, affectedIssues: 1 })

    const row = () => m.env.db.prepare('SELECT status FROM issue WHERE id = ?').get(issue.id) as { status: string }
    expect(row().status).toBe('todo')
    const move = async (id: string) => m.ceoMatch('POST', `/issues/${id}:move`, etagOf(await m.ceo('GET', `/issues/${id}`)), { status: 'doing' })
    const no = await move(issue.id)
    expect(problem(no).subcode, no.body).toBe('spec_unsigned')
    expect(row().status).toBe('todo')
    expect((await move(onOld.id)).statusCode).toBe(200)
    expect((await m.sign(a.id)).statusCode).toBe(200)
    const yes = await move(issue.id)
    expect(yes.statusCode, yes.body).toBe(200)
  })
})

describe('spec-0046 REQ-2: koşullar yazma işleminin içinde yeniden denetlenir', () => {
  const inner = () => (m.env.services.signatureSource as unknown as { d: { uow: { writeAsync: (...a: unknown[]) => Promise<unknown> }; identity: { isKnownCredential: (id: string) => Promise<boolean> } } }).d
  /** `change`, ön denetim geçtikten sonra ve yazma işlemi başlamadan uygulanır. */
  function between(change: () => unknown): void {
    const { uow } = inner()
    const real = uow.writeAsync.bind(uow)
    vi.spyOn(uow, 'writeAsync').mockImplementationOnce(async (...a) => {
      await change()
      return real(...a)
    })
  }
  const run = (q: string, ...args: unknown[]) => void m.env.db.prepare(q).run(...args)
  const webauthn = async (projectId: string) => expect((await m.ceo('PUT', '/approval-policies/spec_sign', { body: { mode: 'webauthn', project: projectId } })).statusCode).toBe(200)

  it.each([
    ['politika sıkılaştı', 403, 'webauthn_required', (id: string) => webauthn(id)],
    ['bekleyen imza onayı oluştu', 409, 'signature_source_pending', (id: string) => submitted(id)],
    ['git bağlantısı kaldırıldı', 409, 'git_not_connected', (id: string) => run('DELETE FROM git_connection WHERE project_id = ?', id)],
    ['proje arşivlendi', 409, 'project_archived', (id: string) => run("UPDATE project SET archived_at = '2026-01-01T00:00:00.000Z' WHERE id = ?", id)],
    ['oturum iptal edildi', 401, 'unauthenticated', () => run("UPDATE session SET revoked_at = '2026-01-01T00:00:00.000Z'")],
  ])('%s: %i %s, ayar değişmez', async (_name, status, code, change) => {
    const p = await setup()
    between(() => change(p.id))
    const r = await put(p.id, 'git')
    const got = problem(r) as { code: string; subcode?: string }
    expect([r.statusCode, got.subcode ?? got.code], r.body).toEqual([status, code])
    expect(stored(p.id)).toBe('tabtab')
    expect(events()).toHaveLength(0)
  })

  it('passkey istek ile yazma arasında iptal edildi: 422', async () => {
    const p = await setup()
    await webauthn(p.id)
    const proof = await m.signedFor({ subjectType: 'signature_source', subjectId: p.id, bind: { signatureSource: 'git' } })
    vi.spyOn(inner().identity, 'isKnownCredential').mockResolvedValueOnce(false)
    const r = await put(p.id, 'git', proof)
    expect([r.statusCode, problem(r).code], r.body).toEqual([422, 'assertion_invalid'])
    expect(stored(p.id)).toBe('tabtab')
    expect(events()).toHaveLength(0)
  })
})

describe('spec-0046 REQ-2: müşteri görünümü', () => {
  it('spec yanıtı imza kaynağını taşımaz ve süzgeç ajandaki gibi reddedilir', async () => {
    const p = await setup()
    const sp = await newSpec(p.id)
    run_("UPDATE spec SET visibility = 'customer' WHERE id = ?", sp.id)
    run_("UPDATE project SET visibility = 'customer' WHERE id = ?", p.id)
    run_('UPDATE session SET customer_view = 1')
    const one = await m.ceo('GET', `/specs/${sp.id}`)
    expect(one.statusCode, one.body).toBe(200)
    expect(body(one)).not.toHaveProperty('signatureSource')
    const items = body(await m.ceo('GET', '/specs')).items as object[]
    expect(items).toHaveLength(1)
    expect(items.some((x) => 'signatureSource' in x)).toBe(false)
    for (const s of ['git', 'tabtab']) {
      const r = await m.ceo('GET', `/specs?signatureSource=${s}`)
      expect([r.statusCode, problem(r).code], r.body).toEqual([403, 'agent_not_allowed'])
    }
  })
})
const run_ = (q: string, ...args: unknown[]) => void m.env.db.prepare(q).run(...args)

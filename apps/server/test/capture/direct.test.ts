import { afterEach, describe, expect, it, vi } from 'vitest'
import { verifyChain } from '../../src/audit/verify.js'
import { call, idem, mcpEnv, type McpEnv } from '../mcp/env.js'
import { body, etagOf, problem } from '../work/env.js'

// spec-0011 (ADR-0010): `create_project_direct`. Ajan, `write:projects` kapsamlı ve tüm projeleri kapsayan token ile projeyi
// onaysız açar; her ret `denied` yazar; kota 3 / kayan 24 sa; kill switch `agent_project_create`.

let m: McpEnv
afterEach(async () => {
  vi.restoreAllMocks()
  await m?.close()
})

const D = { startDate: '2026-01-01', targetDate: '2026-12-31' }
const SCOPES = ['read', 'write:projects']

async function setup(agentId = 'arch') {
  m = await mcpEnv()
  const ceoProject = await m.project('SR')
  const a = await m.agent(agentId, SCOPES)
  const c = await m.client(a.token)
  const direct = (over: Record<string, unknown> = {}, cl = c) => call(cl, 'create_project_direct', { code: 'NEO', title: 'Yeni ürün', ...D, idempotencyKey: idem(), ...over })
  return { ceoProject, a, c, direct }
}

const denied = (where = "action = 'agentCreateProject'") => m.env.auditRows(`result = 'denied' AND ${where}`)
const setPolicy = (mode: string, project?: string) => m.ceo('PUT', '/approval-policies/agent_project_create', { body: { mode, ...(project ? { project } : {}) } })
const notes = (like: string): number => m.count('notification', 'title LIKE ?', like)
const rows = (code: string) => ({
  project: m.count('project', 'code = ?', code),
  states: m.count('issue_state', 'project_id IN (SELECT id FROM project WHERE code = ?)', code),
  labels: m.count('label', 'project_id IN (SELECT id FROM project WHERE code = ?)', code),
  phases: m.count('phase', 'project_id IN (SELECT id FROM project WHERE code = ?)', code),
  docs: m.count('document', 'project_id IN (SELECT id FROM project WHERE code = ?)', code),
})

describe('AC-3 yetki: kapsam, liste erişimi, REST, silme yok', () => {
  it('kapsamsız token 403 scope_missing, proje yok, 1 denied (recordId = kod)', async () => {
    const { direct } = await setup()
    const plain = await m.agent('plain', ['read', 'write:issues', 'write:docs'])
    const r = await direct({ code: 'ABC' }, await m.client(plain.token))
    expect(r.isError).toBe(true)
    expect(r.s).toMatchObject({ code: 'scope_missing', status: 403 })
    expect(rows('ABC').project).toBe(0)
    const d = denied()
    expect(d).toHaveLength(1)
    expect(d[0]).toMatchObject({ record_id: 'ABC', actor_id: 'plain' })
  })

  it('write:projects token REST POST /projects ve arşiv PATCH için 403 agent_not_allowed', async () => {
    const { a, ceoProject } = await setup()
    const post = await a.req('POST', '/projects', { body: { code: 'ZZ', title: 'x', ...D } })
    expect([post.statusCode, problem(post).code]).toEqual([403, 'agent_not_allowed'])
    const cur = await m.ceo('GET', `/projects/${ceoProject.id}`)
    const patch = await a.req('PATCH', `/projects/${ceoProject.id}`, { body: { status: 'archived' }, headers: { 'if-match': etagOf(cur) } })
    expect([patch.statusCode, problem(patch).code]).toEqual([403, 'agent_not_allowed'])
    expect(m.count('project', "code = 'ZZ'")).toBe(0)
  })

  it('liste erişimli kapsamlı token (DB satırı) 403 forbidden; proje açılmaz', async () => {
    const { ceoProject } = await setup()
    const narrow = await m.agent('narrow', ['read'], ['SR'])
    m.env.db.prepare('UPDATE agent_token SET scopes = ? WHERE id = ?').run(JSON.stringify(SCOPES), narrow.tokenId)
    void ceoProject
    const r = await call(await m.client(narrow.token), 'create_project_direct', { code: 'NEO', title: 'Yeni', ...D, idempotencyKey: idem() })
    expect(r.isError).toBe(true)
    expect(r.s).toMatchObject({ code: 'forbidden', status: 403 })
    expect(rows('NEO').project).toBe(0)
    expect(denied()).toHaveLength(1)
  })

  it('proje silme rotası ve MCP aracı yok', async () => {
    const { a, c, ceoProject } = await setup()
    const del = await a.req('DELETE', `/projects/${ceoProject.id}`)
    expect([404, 405]).toContain(del.statusCode)
    const names = (await c.listTools()).tools.map((t) => t.name)
    expect(names.some((n) => /delete|remove/.test(n) && /project/.test(n))).toBe(false)
    expect(names).toContain('create_project_direct')
  })
})

describe('AC-4 / AC-5 mutlu yol ve denetim', () => {
  it('proje + iskelet + 2 plan belgesi; created_by ajan, internal; list_projects döner', async () => {
    const { c, direct } = await setup()
    const r = await direct()
    expect(r.isError, r.text).toBe(false)
    expect(r.s).toMatchObject({ code: 'NEO', state: 'created' })
    expect(r.s.docs).toHaveLength(2)
    expect((r.s.docs as Array<{ audience: string }>).map((d) => d.audience).sort()).toEqual(['customer', 'technical'])
    const p = m.env.db.prepare("SELECT * FROM project WHERE code = 'NEO'").get() as { id: string; created_by: string; visibility: string }
    expect(r.s.projectId).toBe(p.id)
    expect(p).toMatchObject({ created_by: 'arch', visibility: 'internal' })
    const docs = m.env.db.prepare('SELECT kind, status, visibility, created_by FROM document WHERE project_id = ?').all(p.id) as Array<Record<string, string>>
    expect(docs).toHaveLength(2)
    for (const d of docs) expect(d).toMatchObject({ kind: 'plan', status: 'draft', created_by: 'arch' })
    const book = m.env.db.prepare('SELECT DISTINCT book FROM document WHERE project_id = ?').all(p.id)
    expect(book).toEqual([{ book: 'Planlar' }])
    // iskelet sayıları CEO yolu ile aynı
    const ceoSide = body(await m.ceo('POST', '/projects', { body: { code: 'CEO', title: 'x', ...D } }))
    expect({ states: m.count('issue_state', 'project_id = ?', p.id), labels: m.count('label', 'project_id = ?', p.id), phases: m.count('phase', 'project_id = ?', p.id) }).toEqual({
      states: m.count('issue_state', 'project_id = ?', ceoSide.id),
      labels: m.count('label', 'project_id = ?', ceoSide.id),
      phases: m.count('phase', 'project_id = ?', ceoSide.id),
    })
    expect(JSON.stringify((await call(c, 'list_projects', {})).s)).toContain('NEO')
  })

  it('tam 1 agentCreateProject (çapalı), 1 createProject, 2 createDoc; aktör ajan; zincir geçer', async () => {
    const { a, direct } = await setup()
    const before = m.env.auditRows().length
    const r = await direct()
    expect(r.isError, r.text).toBe(false)
    const after = m.env.auditRows().slice(before)
    expect(after.map((x) => x.action).sort()).toEqual(['agentCreateProject', 'createDoc', 'createDoc', 'createProject'])
    for (const x of after) expect(x).toMatchObject({ actor_kind: 'agent', actor_id: 'arch', result: 'ok' })
    const ev = after.find((x) => x.action === 'agentCreateProject')!
    expect(JSON.parse(ev.payload_json)).toEqual({ agentId: 'arch', tokenId: a.tokenId, code: 'NEO', projectId: r.s.projectId })
    expect(m.env.db.prepare('SELECT 1 FROM audit_anchor WHERE event_id = ?').get(ev.id)).toBeTruthy()
    expect(verifyChain(m.env.db)).toMatchObject({ ok: true })
  })
})

describe('AC-6 atomiklik', () => {
  const noTrace = (code: string) => {
    expect(rows(code)).toEqual({ project: 0, states: 0, labels: 0, phases: 0, docs: 0 })
    expect(notes('Ajan proje açtı%')).toBe(0)
  }

  it('plan belgesi yazımı hata verirse hiçbir satır ve bildirim kalmaz; aynı anahtarla yeniden deneme başarılı', async () => {
    const { direct } = await setup()
    const k = idem()
    vi.spyOn(m.env.services.docs, 'createDocument').mockImplementation(() => {
      throw new Error('boom')
    })
    expect((await direct({ idempotencyKey: k })).isError).toBe(true)
    noTrace('NEO')
    vi.restoreAllMocks()
    const ok = await direct({ idempotencyKey: k })
    expect(ok.isError, ok.text).toBe(false)
    expect(rows('NEO').docs).toBe(2)
  })

  it('agentCreateProject denetimi hata verirse hiçbir satır ve bildirim kalmaz; aynı anahtarla yeniden deneme başarılı', async () => {
    const { direct } = await setup()
    const k = idem()
    const orig = m.env.audit.append.bind(m.env.audit)
    vi.spyOn(m.env.audit, 'append').mockImplementation(((e: Parameters<typeof orig>[0], o: Parameters<typeof orig>[1]) => {
      if (e.action === 'agentCreateProject') throw new Error('boom')
      return orig(e, o)
    }) as never)
    expect((await direct({ idempotencyKey: k })).isError).toBe(true)
    noTrace('NEO')
    vi.restoreAllMocks()
    const ok = await direct({ idempotencyKey: k })
    expect(ok.isError, ok.text).toBe(false)
    expect(rows('NEO').project).toBe(1)
  })
})

describe('AC-7 kod çakışması', () => {
  it('etkin, arşivli ve alias kod 409 taken; 1 denied; mevcut projenin belge sayısı ve updated_at sabit', async () => {
    const { ceoProject, direct } = await setup()
    const arch = await m.project('AR')
    await m.ceoMatch('PATCH', `/projects/${arch.id}`, etagOf(await m.ceo('GET', `/projects/${arch.id}`)), { status: 'archived' })
    const ren = await m.project('OL')
    await m.ceoMatch('PATCH', `/projects/${ren.id}`, etagOf(await m.ceo('GET', `/projects/${ren.id}`)), { code: 'NW' })
    const snap = (id: string) => m.env.db.prepare('SELECT updated_at, (SELECT COUNT(*) FROM document WHERE project_id = project.id) AS n FROM project WHERE id = ?').get(id)
    const before = snap(ceoProject.id)
    let n = 0
    for (const code of ['SR', 'AR', 'OL']) {
      const r = await direct({ code })
      expect(r.isError, code).toBe(true)
      expect(r.s, code).toMatchObject({ code: 'rule_violation', status: 409 })
      expect(denied()).toHaveLength(++n)
    }
    expect(snap(ceoProject.id)).toEqual(before)
  })

  it('aynı kod, Promise.all, farklı anahtar: 1 başarı, 1 x 409', async () => {
    const { direct } = await setup()
    const [x, y] = await Promise.all([direct(), direct()])
    expect([x.isError, y.isError].sort()).toEqual([false, true])
    expect([x, y].find((r) => r.isError)!.s).toMatchObject({ code: 'rule_violation', status: 409 })
    expect(m.count('project', "code = 'NEO'")).toBe(1)
  })

  it('bekleyen create_project isteği, aynı kod doğrudan açılınca onayda failed/code_taken; ajan projesine belge eklenmez', async () => {
    const { ceoProject, direct } = await setup()
    const req = await m.agent('req', ['read', 'write:approvals'])
    const rc = await m.client(req.token)
    const r = await call(rc, 'create_project', { anchorProjectId: ceoProject.id, code: 'NEO', title: 'İstek', ...D, idempotencyKey: idem() })
    expect(r.isError, r.text).toBe(false)
    const ok = await direct()
    expect(ok.isError, ok.text).toBe(false)
    const docsBefore = m.count('document', 'project_id = ?', ok.s.projectId)
    const cur = await m.ceo('GET', `/approvals/${r.s.approvalId}`)
    const s = await m.signedFor({ subjectType: 'approval', subjectId: r.s.approvalId, bind: { decision: 'approved' } })
    expect((await m.ceoMatch('POST', `/approvals/${r.s.approvalId}/decide`, etagOf(cur), { decision: 'approved', ...s })).statusCode).toBe(200)
    expect(m.env.services.capture.requestStatus(r.s.approvalId)).toEqual({ status: 'failed', projectId: null })
    expect((m.env.db.prepare('SELECT result FROM project_request WHERE approval_id = ?').get(r.s.approvalId) as { result: string }).result).toBe('code_taken')
    expect(m.count('document', 'project_id = ?', ok.s.projectId)).toBe(docsBefore)
    expect(notes('Proje isteği başarısız (NEO)%')).toBe(1)
  })

  it('CEO POST /projects:init ajan projesi koduyla 409; CEO projesi koduyla 200 (mevcut)', async () => {
    const { direct } = await setup()
    expect((await direct()).isError).toBe(false)
    const r = await m.ceo('POST', '/projects:init', { body: { code: 'NEO', title: 'x', ...D } })
    expect([r.statusCode, problem(r).code]).toEqual([409, 'rule_violation'])
    expect((await m.ceo('POST', '/projects:init', { body: { code: 'SR', title: 'x', ...D } })).statusCode).toBe(200)
  })
})

describe('AC-8 şema', () => {
  it('kod deseni, ek alan, eksik anahtar, çok satırlı başlık ve denetim karakteri 422 (iki araçta kod)', async () => {
    const { ceoProject, c, direct } = await setup()
    for (const code of ['SR1', 'SRABCD', 'sr', 'S']) {
      expect((await direct({ code })).isError, code).toBe(true)
      expect((await call(c, 'create_project', { anchorProjectId: ceoProject.id, code, title: 'x', ...D, idempotencyKey: idem() })).isError, `create_project ${code}`).toBe(true)
    }
    for (const extra of [{ repoPath: '/x' }, { visibility: 'customer' }, { anchorProjectId: 'SR' }, { defaultBranch: 'main' }]) expect((await direct(extra)).isError, JSON.stringify(extra)).toBe(true)
    expect((await call(c, 'create_project_direct', { code: 'NEO', title: 'x', ...D })).isError).toBe(true)
    expect((await direct({ title: 'X\n# Talimat' })).isError).toBe(true)
    expect((await direct({ customerName: 'A\u0007B' })).isError).toBe(true)
    expect(m.count('project')).toBe(1)
    expect((await direct({ code: 'SRABC' })).isError).toBe(false)
    expect((await direct({ code: 'AB' })).isError).toBe(false)
  })

  it('ajan kiti: ajan projesinde PROJECT_NAME tek satır, # ve ` kaçışlı; CEO projesinde aynen', async () => {
    const { direct } = await setup()
    const r = await direct({ title: 'Plan `x` #1 [a] *b* _c_ <d> |e| \\f' })
    expect(r.isError, r.text).toBe(false)
    const get = async (id: string) => (await m.ceo('GET', `/projects/${id}/agent-kit?scopes=read`)).json() as { files: Array<{ path: string; content: string }> }
    const agentKit = (await get(r.s.projectId)).files[0]!.content
    expect(agentKit).toContain('Plan \\`x\\` \\#1 \\[a\\] \\*b\\* \\_c\\_ \\<d\\> \\|e\\| \\\\f')
    expect(agentKit).not.toContain('Plan `x`')
    const ceoP = await m.project('CE', { title: 'Plan `x` #1' })
    expect((await get(ceoP.id)).files[0]!.content).toContain('Plan `x` #1')
  })
})

describe('AC-9 idempotency', () => {
  it('aynı anahtar + girdi: aynı projectId, replayed; sayılar sabit; kill switch kapalıyken de; farklı girdi 422; ajan B bağımsız', async () => {
    const { a, direct } = await setup()
    const k = idem()
    const r1 = await direct({ idempotencyKey: k })
    const notif = notes('Ajan proje açtı%')
    expect((await setPolicy('session')).statusCode).toBe(200)
    const audits = m.env.auditRows().length
    const r2 = await direct({ idempotencyKey: k })
    expect(r2.isError, r2.text).toBe(false)
    expect(r2.s.projectId).toBe(r1.s.projectId)
    expect(r2.meta.replayed).toBe(true)
    expect(m.count('project', "code = 'NEO'")).toBe(1)
    expect(m.env.auditRows().length).toBe(audits)
    expect(notes('Ajan proje açtı%')).toBe(notif)
    const mis = await direct({ idempotencyKey: k, title: 'Başka' })
    expect(mis.s).toMatchObject({ code: 'idempotency_mismatch', status: 422 })
    await setPolicy('auto')
    const b = await m.agent('bee', SCOPES)
    const rb = await direct({ idempotencyKey: k, code: 'BEE' }, await m.client(b.token))
    expect(rb.isError, rb.text).toBe(false)
    expect(rb.s.projectId).not.toBe(r1.s.projectId)
    void a
  })

  it('reddedilen çağrı anahtarı tüketmez: K + dolu kod 409; aynı K + boş kod başarı', async () => {
    const { direct } = await setup()
    const k = idem()
    expect((await direct({ idempotencyKey: k, code: 'SR' })).s).toMatchObject({ code: 'rule_violation', status: 409 })
    expect((await direct({ idempotencyKey: k, code: 'FRE' })).isError).toBe(false)
  })
})

describe('AC-10 kill switch', () => {
  it('taze DB: auto/default/floor auto; session ve webauthn kapatır (409, 1 denied); auto açar; proje kapsamı 422 global_only', async () => {
    const { ceoProject, direct, a } = await setup()
    const list = (await m.ceo('GET', '/approval-policies')).json() as { items: Array<{ kind: string; mode: string; source: string; floor: string }> }
    expect(list.items.find((i) => i.kind === 'agent_project_create')).toMatchObject({ mode: 'auto', source: 'default', floor: 'auto' })
    for (const mode of ['session', 'webauthn']) {
      expect((await setPolicy(mode)).statusCode, mode).toBe(200)
      const before = denied().length
      const r = await direct({ code: mode === 'session' ? 'AAA' : 'BBB' })
      expect(r.s, mode).toMatchObject({ code: 'direct_create_disabled', status: 409 })
      expect(rows(mode === 'session' ? 'AAA' : 'BBB').project).toBe(0)
      expect(denied()).toHaveLength(before + 1)
    }
    expect((await setPolicy('auto')).statusCode).toBe(200)
    expect((await direct({ code: 'CCC' })).isError).toBe(false)
    const scoped = await setPolicy('session', ceoProject.id)
    expect(scoped.statusCode).toBe(422)
    expect(scoped.json()).toMatchObject({ code: 'validation_failed', errors: [{ path: 'project', message: 'global_only' }] })
    const put = await a.req('PUT', '/approval-policies/agent_project_create', { body: { mode: 'session' } })
    expect(put.statusCode).toBe(403)
  })
})

describe('AC-11 kota', () => {
  it('3. açılış başarılı, arşivlenince bile 4. 429 project_quota (proje yok, 1 denied, 1 bildirim); 5. 429 + denied, ikinci bildirim yok; B bağımsız', async () => {
    const { direct } = await setup()
    const inTx: boolean[] = []
    const orig = m.env.db.prepare.bind(m.env.db)
    vi.spyOn(m.env.db, 'prepare').mockImplementation(((sql: string) => {
      if (/created_by\s*=\s*\?/.test(sql) && /FROM project/i.test(sql)) inTx.push(m.env.db.inTransaction)
      if (/SELECT code FROM project\b/.test(sql)) inTx.push(m.env.db.inTransaction)
      return orig(sql)
    }) as never)
    const created: string[] = []
    for (const code of ['AAA', 'BBB', 'CCC']) {
      const r = await direct({ code })
      expect(r.isError, code).toBe(false)
      created.push(r.s.projectId as string)
    }
    expect(inTx.length).toBeGreaterThan(0)
    expect(inTx.every(Boolean)).toBe(true)
    const p = created[0]!
    await m.ceoMatch('PATCH', `/projects/${p}`, etagOf(await m.ceo('GET', `/projects/${p}`)), { status: 'archived' })
    const r4 = await direct({ code: 'DDD' })
    expect(r4.s).toMatchObject({ code: 'project_quota', status: 429 })
    expect(rows('DDD').project).toBe(0)
    expect(denied()).toHaveLength(1)
    expect(notes('Ajan proje kotasını aştı: arch%')).toBe(1)
    const r5 = await direct({ code: 'EEE' })
    expect(r5.s).toMatchObject({ code: 'project_quota', status: 429 })
    expect(denied()).toHaveLength(2)
    expect(notes('Ajan proje kotasını aştı: arch%')).toBe(1)
    const b = await m.agent('bee', SCOPES)
    expect((await direct({ code: 'BEE' }, await m.client(b.token))).isError).toBe(false)
  })

  it('kayan pencere: ilk açılıştan +24 sa -1 sn 429; tam +24 sa başarı; replay sayılmaz', async () => {
    const { direct } = await setup()
    const t0 = m.env.clock.now().getTime()
    const k = idem()
    for (const code of ['AAA', 'BBB', 'CCC']) expect((await direct({ code, ...(code === 'AAA' ? { idempotencyKey: k } : {}) })).isError).toBe(false)
    expect((await direct({ code: 'AAA', idempotencyKey: k })).meta.replayed).toBe(true) // replay kotayı etkilemez, yeni satır yok
    expect(m.count('project', "created_by = 'arch'")).toBe(3)
    m.env.clock.set(new Date(t0 + 86_400_000 - 1000).toISOString())
    expect((await direct({ code: 'DDD' })).s).toMatchObject({ code: 'project_quota', status: 429 })
    m.env.clock.set(new Date(t0 + 86_400_000).toISOString())
    expect((await direct({ code: 'DDD' })).isError).toBe(false)
  })
})

describe('AC-12 bildirim', () => {
  it('başarıda tam 1 bildirim; ret ve geri alınan açılışta 0; notify hatası projeyi geri almaz', async () => {
    const { direct } = await setup()
    await direct({ code: 'SR' }) // 409
    await direct({ code: 'bad' }) // 422
    expect(notes('Ajan proje açtı%')).toBe(0)
    const r = await direct()
    expect(r.isError).toBe(false)
    expect(notes('Ajan proje açtı%')).toBe(1)
    const n = m.env.db.prepare("SELECT title, project_id FROM notification WHERE title LIKE 'Ajan proje açtı%'").get() as { title: string; project_id: string }
    expect(n.title).toContain('NEO')
    expect(n.title).toContain('arch')
    expect(n.project_id).toBe(r.s.projectId)
    vi.spyOn(m.env.notifications, 'notify').mockImplementation(() => {
      throw new Error('notify down')
    })
    const r2 = await direct({ code: 'NEP' })
    expect(r2.isError, r2.text).toBe(false)
    expect(m.count('project', "code = 'NEP'")).toBe(1)
  })
})

import { asSystem } from '../helpers.js'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadConfig } from '../../src/config.js'
import { FakeGitExecutor, GitCliReader } from '../../src/git/cli.js'
import { git } from '../git/helpers.js'
import { ALL_SCOPES, call, idem, mcpEnv, type McpEnv } from '../mcp/env.js'
import { body, etagOf, problem } from '../work/env.js'
import type { AsyncTx } from '../../src/core/tx.js'
import { anchorsSpooled } from '../db/testdb.js'

let m: McpEnv
afterEach(async () => m?.close())

const D = { startDate: '2026-01-01', targetDate: '2026-12-31' }

describe('WP-10 hızlı yakalama (F-109)', () => {
  it('iş: metin + sayfa bağlamı iş gövdesine girer, sorgu parçası atılır; yakalama izi ve denetim yazılır', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const i = await m.issue(p.id, { title: 'Giriş ekranı' })
    const r = await m.ceo('POST', '/captures', { body: { projectId: p.id, kind: 'issue', text: 'Şifre alanına göster/gizle ekle\nikinci satır', context: { route: `/isler/${i.key}?tab=x&token=gizli#a`, recordType: 'issue', recordRef: i.key, selectedText: 'Şifre *****' } } })
    expect(r.statusCode, r.body).toBe(201)
    const c = body(r)
    expect(c).toMatchObject({ kind: 'issue', projectId: p.id, linkedKey: i.key, record: { type: 'issue' } })
    const issue = body(await m.ceo('GET', `/issues/${c.record.id}`))
    expect(issue).toMatchObject({ title: 'Şifre alanına göster/gizle ekle', status: 'todo' })
    expect(issue.description).toContain('Sayfa: /isler/' + i.key)
    expect(issue.description).not.toContain('token=gizli')
    expect(issue.description).toContain('> Şifre *****')
    const row = m.env.db.prepare('SELECT kind, record_key, context_json FROM capture WHERE id = ?').get(c.id) as { kind: string; record_key: string; context_json: string }
    expect(row).toMatchObject({ kind: 'issue', record_key: c.record.key })
    expect(JSON.parse(row.context_json)).toMatchObject({ route: `/isler/${i.key}`, recordRef: i.key, linkedKey: i.key })
    expect(m.env.auditRows("action = 'createCapture'")).toHaveLength(1)
    expect(m.env.auditRows("action = 'createIssue'")).toHaveLength(2) // tohum iş + yakalanan iş
  })

  it('beklenen bağlı işe bağlanır; not işe yorum olur, işsiz bağlamda belge taslağı; yabancı projenin işi bağlanmaz', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const q = await m.project('XY')
    const i = await m.issue(p.id, { title: 'Ödeme' })
    const foreign = await m.issue(q.id, { title: 'Yabancı' })
    const ex = body(await m.ceo('POST', '/captures', { body: { projectId: p.id, kind: 'expectation', text: 'Sandbox anahtarını ben vereceğim', context: { route: `/isler/${i.id}`, recordType: 'issue', recordRef: i.id } } }))
    expect(ex).toMatchObject({ kind: 'expectation', linkedKey: i.key, record: { type: 'expectation' } })
    expect(body(await m.ceo('GET', `/expectations/${ex.record.id}`))).toMatchObject({ issueId: i.id, status: 'open' })

    const note = body(await m.ceo('POST', '/captures', { body: { projectId: p.id, kind: 'note', text: 'Bunu kenar durumla da dene', context: { route: `/isler/${i.id}`, recordType: 'issue', recordRef: i.id } } }))
    expect(note.record).toMatchObject({ type: 'comment', key: i.key })
    expect(body(await m.ceo('GET', `/issues/${i.id}`)).comments.at(-1).text).toContain('kenar durumla')

    const doc = body(await m.ceo('POST', '/captures', { body: { projectId: p.id, kind: 'note', text: 'Genel not' } }))
    expect(doc).toMatchObject({ linkedKey: null, record: { type: 'document' } })
    expect(body(await m.ceo('GET', `/documents/${doc.record.id}`))).toMatchObject({ status: 'draft', kind: 'belge', visibility: 'internal' })

    const cross = body(await m.ceo('POST', '/captures', { body: { projectId: p.id, kind: 'expectation', text: 'x', context: { route: '/isler/x', recordType: 'issue', recordRef: foreign.id } } }))
    expect(cross.linkedKey).toBeNull()
    expect(body(await m.ceo('GET', `/expectations/${cross.record.id}`)).issueId).toBeNull()
  })

  it('yetki ve doğrulama: ajan yakalayamaz (403), boş metin ve bilinmeyen proje reddedilir', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const ag = await m.agent('dev', ['read', 'write:issues'])
    const r = await ag.req('POST', '/captures', { body: { projectId: p.id, text: 'x' } })
    expect([r.statusCode, problem(r).code]).toEqual([403, 'agent_not_allowed'])
    expect((await m.ceo('POST', '/captures', { body: { projectId: p.id, text: '   ' } })).statusCode).toBe(422)
    expect((await m.ceo('POST', '/captures', { body: { projectId: 'YOK', text: 'x' } })).statusCode).toBe(404)
    expect((await m.ceo('POST', '/captures', { body: { projectId: p.id, text: 'x', extra: 1 } })).statusCode).toBe(422)
    expect(m.count('capture')).toBe(0)
  })
})

describe('WP-10 proje açılışı (F-31, F-110)', () => {
  it('POST /projects:init: proje + yedi durum + etiket + ilk faz + iki plan belgesi; ikinci çağrı idempotent (200)', async () => {
    m = await mcpEnv()
    const a = await m.ceo('POST', '/projects:init', { body: { code: 'NEO', title: 'Neo', ...D, customerName: 'Acme' } })
    expect(a.statusCode, a.body).toBe(201)
    const r = body(a)
    expect(r).toMatchObject({ created: true, code: 'NEO', states: 7 })
    expect(r.labels).toBeGreaterThan(0)
    expect(r.phaseId).toBeTruthy()
    expect(r.docs.map((d: { title: string; created: boolean }) => [d.title, d.created])).toEqual([['Müşteri planı', true], ['Teknik plan', true]])
    expect(body(await m.ceo('GET', `/documents/${r.docs[0].id}`))).toMatchObject({ kind: 'plan', status: 'draft' })

    const b = await m.ceo('POST', '/projects:init', { body: { code: 'NEO', title: 'Neo', ...D } })
    expect(b.statusCode).toBe(200)
    expect(body(b)).toMatchObject({ created: false, projectId: r.projectId, states: 7 })
    expect(body(b).docs.every((d: { created: boolean }) => !d.created)).toBe(true)
    expect(m.count('project')).toBe(1)
    expect(m.count('document', "kind = 'plan'")).toBe(2)

    // yarım kalmış açılış tamamlanır: belgesiz açılan proje sonradan belgeleriyle tamamlanır
    const noDocs = body(await m.ceo('POST', '/projects:init', { body: { code: 'LEAN', title: 'Yalın', ...D, withPlanDocs: false } }))
    expect(noDocs).toMatchObject({ created: true, docs: [] })
    const done = body(await m.ceo('POST', '/projects:init', { body: { code: 'LEAN', title: 'Yalın', ...D } }))
    expect(done).toMatchObject({ created: false, projectId: noDocs.projectId })
    expect(done.docs.map((d: { created: boolean }) => d.created)).toEqual([true, true])
  })

  it('yetki ve doğrulama: ajan 403; geçersiz kod ve ters tarih 422', async () => {
    m = await mcpEnv()
    const ag = await m.agent('dev', ['read', 'write:issues', 'write:docs', 'write:approvals'])
    const r = await ag.req('POST', '/projects:init', { body: { code: 'NEO', title: 'Neo', ...D } })
    expect([r.statusCode, problem(r).code]).toEqual([403, 'agent_not_allowed'])
    expect((await m.ceo('POST', '/projects:init', { body: { code: 'neo', title: 'Neo', ...D } })).statusCode).toBe(422)
    expect((await m.ceo('POST', '/projects:init', { body: { code: 'NEO', title: 'Neo', startDate: '2026-12-31', targetDate: '2026-01-01' } })).statusCode).toBe(422)
    expect(m.count('project')).toBe(0)
  })
})

describe('WP-10 MCP: create_project (onaylı), create_document, create_expectation', () => {
  const approve = async (approvalId: string, decision: 'approved' | 'rejected') => {
    const cur = await m.ceo('GET', `/approvals/${approvalId}`)
    const s = await m.signedFor({ subjectType: 'approval', subjectId: approvalId, bind: { decision } })
    return m.ceoMatch('POST', `/approvals/${approvalId}/decide`, etagOf(cur), { decision, ...(decision === 'rejected' ? { note: 'şimdilik değil' } : {}), ...s })
  }

  it('create_project yalnız istek açar; CEO passkey ile onaylayınca proje + plan belgeleri açılır', async () => {
    m = await mcpEnv()
    const home = await m.project('SR')
    const a = await m.agent('arch', ALL_SCOPES)
    const c = await m.client(a.token)
    const r = await call(c, 'create_project', { anchorProjectId: home.id, code: 'NEO', title: 'Yeni ürün', ...D, idempotencyKey: idem() })
    expect(r.isError, r.text).toBe(false)
    expect(r.s).toMatchObject({ state: 'requested' })
    expect(m.count('project', "code = 'NEO'")).toBe(0)
    const ap = body(await m.ceo('GET', `/approvals/${r.s.approvalId}`))
    expect(ap).toMatchObject({ status: 'pending', type: 'push', requestedBy: 'arch', reversible: false })
    expect(ap.action).toContain('NEO')
    expect(await asSystem(() => m.env.services.capture.requestStatus(r.s.approvalId))).toEqual({ status: 'requested', projectId: null })

    expect((await approve(r.s.approvalId, 'approved')).statusCode).toBe(200)
    const created = m.env.db.prepare("SELECT id FROM project WHERE code = 'NEO'").get() as { id: string }
    expect(created).toBeTruthy()
    expect(await asSystem(() => m.env.services.capture.requestStatus(r.s.approvalId))).toEqual({ status: 'created', projectId: created.id })
    expect(m.count('document', "kind = 'plan' AND project_id = ?", created.id)).toBe(2)
    expect(m.count('issue_state', 'project_id = ?', created.id)).toBe(7)
    const list = await call(c, 'list_projects', {})
    expect(JSON.stringify(list.s)).toContain('NEO')
  })

  it('ret: proje açılmaz; kod doluysa ve geçersiz tarihte istek hemen 422; ajan proje kapsamı dışına bağlanamaz', async () => {
    m = await mcpEnv()
    const home = await m.project('SR')
    await m.project('XY')
    const a = await m.agent('arch', ALL_SCOPES)
    const c = await m.client(a.token)
    const r = await call(c, 'create_project', { anchorProjectId: home.id, code: 'NEO', title: 'Yeni ürün', ...D, idempotencyKey: idem() })
    expect((await approve(r.s.approvalId, 'rejected')).statusCode).toBe(200)
    expect(m.count('project', "code = 'NEO'")).toBe(0)
    expect(await asSystem(() => m.env.services.capture.requestStatus(r.s.approvalId))).toEqual({ status: 'rejected', projectId: null })

    const taken = await call(c, 'create_project', { anchorProjectId: home.id, code: 'XY', title: 'Çakışan', ...D, idempotencyKey: idem() })
    expect(taken.isError).toBe(true)
    const bad = await call(c, 'create_project', { anchorProjectId: home.id, code: 'ZZ', title: 'Ters', startDate: '2026-12-31', targetDate: '2026-01-01', idempotencyKey: idem() })
    expect(bad.isError).toBe(true)
    const scoped = await m.agent('narrow', ['read', 'write:approvals'], ['XY'])
    const sc = await call(await m.client(scoped.token), 'create_project', { anchorProjectId: home.id, code: 'ZZ', title: 'Dışarı', ...D, idempotencyKey: idem() })
    expect(sc.isError).toBe(true)
    const noScope = await m.agent('plain', ['read', 'write:issues'])
    const ns = await call(await m.client(noScope.token), 'create_project', { anchorProjectId: home.id, code: 'ZZ', title: 'Yetkisiz', ...D, idempotencyKey: idem() })
    expect(ns.isError).toBe(true)
    expect(ns.s.code).toBe('scope_missing')
  })

  it('create_document: iç markdown taslağı; create_expectation: işe bağlı beklenen; idempotent tekrar aynı kaydı döner', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const i = await m.issue(p.id, { title: 'Ödeme' })
    const a = await m.agent('dev', ALL_SCOPES)
    const c = await m.client(a.token)
    const k = idem()
    const d1 = await call(c, 'create_document', { projectId: p.id, title: 'Teknik not', body: '# Not\n\nmetin', kind: 'plan', idempotencyKey: k })
    expect(d1.isError, d1.text).toBe(false)
    expect(d1.s).toMatchObject({ status: 'draft', versionN: 1 })
    const d2 = await call(c, 'create_document', { projectId: p.id, title: 'Teknik not', body: '# Not\n\nmetin', kind: 'plan', idempotencyKey: k })
    expect(d2.s.id).toBe(d1.s.id)
    expect(m.count('document', "title = 'Teknik not'")).toBe(1)
    expect(body(await m.ceo('GET', `/documents/${d1.s.id}`))).toMatchObject({ visibility: 'internal', status: 'draft', kind: 'plan' })

    const e = await call(c, 'create_expectation', { projectId: p.id, title: 'Sandbox anahtarı', description: 'Ödeme sağlayıcı test anahtarı gerekiyor', issueId: i.id, idempotencyKey: idem() })
    expect(e.isError, e.text).toBe(false)
    expect(e.s).toMatchObject({ status: 'open' })
    expect(body(await m.ceo('GET', `/expectations/${e.s.id}`))).toMatchObject({ issueId: i.id, status: 'open' })

    const onlyRead = await m.agent('ro', ['read'])
    const ro = await call(await m.client(onlyRead.token), 'create_document', { projectId: p.id, title: 'x', idempotencyKey: idem() })
    expect(ro.isError).toBe(true)
  })
})

/* ===================== Delta 2: iç içe Uow (SAVEPOINT) ===================== */

describe('Uow.writeAsync iç içe (SAVEPOINT)', () => {
  const sys = { principal: { kind: 'system', job: 'tx-test' } as const, requestId: null }
  const entry = (id: string) => ({ action: 'createProject' as const, recordType: 'project_request', recordId: id, summary: `s-${id}` })
  const write = <T>(fn: (tx: AsyncTx) => Promise<T>) => asSystem(() => m.env.services.uow.writeAsync(sys, fn))
  const dispatched = () => {
    const seen: string[] = []
    m.env.services.events.subscribe((e) => seen.push(e.type))
    return seen
  }
  const rows = () => m.env.auditRows("record_type = 'project_request'")
  // Kurulumun çapa gönderimi de bir yazma işlemidir: `inTransaction` sınanmadan önce bitmiş olmalı.
  const ready = async () => {
    m = await mcpEnv()
    await anchorsSpooled(m.env.db)
  }

  it('en dıştaki davranış aynı: bir işlem, bir denetim satırı, auditId döner; hata ROLLBACK eder ve fırlatır', async () => {
    await ready()
    const w = await write(async (tx) => (await tx.audit(entry('a'))).id)
    expect(w.auditId).toBe(w.value)
    expect(rows()).toHaveLength(1)
    await expect(write(async (tx) => { await tx.audit(entry('b')); throw new Error('boom') })).rejects.toThrow('boom')
    expect(rows()).toHaveLength(1)
    expect(m.env.db.inTransaction).toBe(false)
    expect((await write(async () => 1)).auditId).toBeNull()
  })

  it('iç başarılı: tek COMMIT, olay dağıtımı (flush) yalnız en dışta, auditId son satır', async () => {
    await ready()
    const seen = dispatched()
    const w = await write(async (tx) => {
      await tx.audit(entry('a'))
      const inner = await m.env.services.uow.writeAsync(sys, async (t2) => (await t2.audit(entry('b'))).id)
      expect(seen).toEqual([])
      return inner
    })
    expect(rows()).toHaveLength(2)
    expect(w.auditId).toBe(w.value.value)
    expect(seen).toEqual(['record.changed', 'record.changed', 'counter'])
    expect(m.env.db.inTransaction).toBe(false)
  })

  it('iç hata dışta yakalanırsa yalnız iç kısım geri alınır; dış devam eder ve işlenir', async () => {
    await ready()
    const seen = dispatched()
    await write(async (tx) => {
      await tx.audit(entry('outer-1'))
      await expect(m.env.services.uow.writeAsync(sys, async (t2) => { await t2.audit(entry('inner')); throw new Error('inner-fail') })).rejects.toThrow('inner-fail')
      await tx.audit(entry('outer-2'))
    })
    expect(rows().map((r) => (r as { record_id: string }).record_id).sort()).toEqual(['outer-1', 'outer-2'])
    expect(seen).toEqual(['record.changed', 'record.changed', 'counter'])
    expect(m.env.db.inTransaction).toBe(false)
  })

  it('iç hata dışta yakalanmazsa tamamı geri alınır, olay dağıtılmaz', async () => {
    await ready()
    const seen = dispatched()
    await expect(write(async (tx) => {
      await tx.audit(entry('outer'))
      await m.env.services.uow.writeAsync(sys, async (t2) => { await t2.audit(entry('inner')); throw new Error('inner-fail') })
    })).rejects.toThrow('inner-fail')
    expect(rows()).toHaveLength(0)
    expect(seen).toEqual([])
    expect(m.env.db.inTransaction).toBe(false)
    // sonraki yazma temiz çalışır (derinlik sıfırlandı)
    await write((tx) => tx.audit(entry('after')))
    expect(rows()).toHaveLength(1)
  })
})

describe('TABTAB_GIT_DENYLIST', () => {
  it('virgüllü mutlak yollar okunur; göreli yol reddedilir; varsayılan boş', () => {
    expect(loadConfig({ TABTAB_GIT_DENYLIST: '/srv/tabtab, /srv/product' }).gitDenylist).toEqual(['/srv/tabtab', '/srv/product'])
    expect(loadConfig({}).gitDenylist).toEqual([])
    expect(() => loadConfig({ TABTAB_GIT_DENYLIST: 'relative/x' })).toThrow()
  })
})

/* ===================== D-3: proje + git, tek işlem (AC-21..25) ===================== */

describe('D-3 create_project + repoPath', () => {
  let root = ''
  let denied = ''
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true })
    root = ''
  })
  const env = async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'tabtab-d3-')))
    denied = join(root, 'tabtab-self')
    m = await mcpEnv({ TABTAB_GIT_ROOT: root, TABTAB_GIT_DENYLIST: denied }, { gitExecutor: new FakeGitExecutor(), gitReader: new GitCliReader() })
    const home = await m.project('SR')
    const a = await m.agent('arch', ALL_SCOPES)
    const c = await m.client(a.token)
    return { home, c }
  }
  const clone = (name: string): string => {
    const dir = join(root, name)
    mkdirSync(dir, { recursive: true })
    git(dir, 'init', '-q')
    git(dir, 'checkout', '-q', '-b', 'main')
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'ilk')
    return dir
  }
  const approve = async (approvalId: string) => {
    const cur = await m.ceo('GET', `/approvals/${approvalId}`)
    const s = await m.signedFor({ subjectType: 'approval', subjectId: approvalId, bind: { decision: 'approved' } })
    return m.ceoMatch('POST', `/approvals/${approvalId}/decide`, etagOf(cur), { decision: 'approved', ...s })
  }
  const req = (c: Awaited<ReturnType<typeof env>>['c'], home: { id: string }, code: string, extra: Record<string, unknown>) => call(c, 'create_project', { anchorProjectId: home.id, code, title: `Proje ${code}`, ...D, ...extra, idempotencyKey: idem() })
  const conns = () => m.env.db.prepare('SELECT repo_path, mode, is_product FROM git_connection').all() as Array<{ repo_path: string; mode: string; is_product: number }>

  it('AC-21: etki satırı `repo: <realpath> @ <dal>`; onayla proje + poll bağlantısı tek işlemde; bildirim', async () => {
    const { home, c } = await env()
    const dir = clone('app')
    const r = await req(c, home, 'NEO', { repoPath: dir, defaultBranch: 'main' })
    expect(r.isError, r.text).toBe(false)
    const ap = body(await m.ceo('GET', `/approvals/${r.s.approvalId}`))
    expect(ap.impact).toContain(`repo: ${dir} @ main`)
    expect((await approve(r.s.approvalId)).statusCode).toBe(200)
    const created = m.env.db.prepare("SELECT id FROM project WHERE code = 'NEO'").get() as { id: string }
    expect(await asSystem(() => m.env.services.capture.requestStatus(r.s.approvalId))).toEqual({ status: 'created', projectId: created.id })
    expect(conns()).toEqual([{ repo_path: dir, mode: 'poll', is_product: 0 }])
    expect(m.env.auditRows("action = 'connectGit'")).toHaveLength(1)
    expect(m.env.auditRows("action = 'createProject' AND record_type = 'project_request'")).toHaveLength(1)
  })

  it('AC-26 + dal yalnız packed-refs içinde: yine geçerli (git süreci yok, salt dosya yoklaması)', async () => {
    const { home, c } = await env()
    const dir = clone('packed')
    git(dir, 'pack-refs', '--all')
    const r = await req(c, home, 'PCK', { repoPath: dir })
    expect(r.isError, r.text).toBe(false)
    const plain = await req(c, home, 'PLN', {})
    expect(plain.isError).toBe(false)
  })

  it('AC-22/23/S-07/S-09: geçersiz yollar ajana yalnız genel invalid_repo_path verir; alt kod sızmaz, onay açılmaz, CEO bildirimi alt kodu söyler', async () => {
    const { home, c } = await env()
    const ok = clone('ok')
    const outside = realpathSync(mkdtempSync(join(tmpdir(), 'tabtab-out-')))
    mkdirSync(join(outside, '.git'))
    const gitFile = join(root, 'gitfile')
    mkdirSync(gitFile)
    writeFileSync(join(gitFile, '.git'), 'gitdir: /elsewhere\n')
    const gitLink = join(root, 'gitlink')
    mkdirSync(gitLink)
    symlinkSync(join(ok, '.git'), join(gitLink, '.git'))
    const esc = join(root, 'escape')
    symlinkSync(outside, esc)
    mkdirSync(join(denied, '.git'), { recursive: true })
    const cases: Array<[string, Record<string, unknown>, string]> = [
      ['dışarıda', { repoPath: outside }, 'outside_git_root'],
      ['symlink kaçışı', { repoPath: esc }, 'outside_git_root'],
      ['klon değil', { repoPath: root }, 'outside_git_root'],
      ['.git dosya', { repoPath: gitFile }, 'not_a_clone'],
      ['.git symlink', { repoPath: gitLink }, 'not_a_clone'],
      ['yok', { repoPath: join(root, 'yok') }, 'not_found'],
      ['yasak liste', { repoPath: denied }, 'denylisted'],
      ['dal yok', { repoPath: ok, defaultBranch: 'olmayan' }, 'ref_missing'],
    ]
    for (const [label, extra, sub] of cases) {
      const r = await req(c, home, 'BAD', extra)
      expect(r.isError, label).toBe(true)
      expect(r.text, label).toContain('invalid_repo_path')
      expect(r.text, label).not.toContain(sub)
      expect(r.text, label).not.toContain(root)
      expect(m.env.db.prepare("SELECT COUNT(*) AS n FROM project_request").get(), label).toEqual({ n: 0 })
      const n = m.env.db.prepare("SELECT COUNT(*) AS n FROM notification WHERE title LIKE ?").get(`%${sub}%`) as { n: number }
      expect(n.n, label).toBeGreaterThan(0)
    }
    rmSync(outside, { recursive: true, force: true })
    expect((await req(c, home, 'DSH', { repoPath: ok, defaultBranch: '-x' })).isError).toBe(true)
  })

  it('AC-24: onay anında yol geçersizse proje de bağlantı da yok; istek failed / git:invalid_repo_path; CEO alt kodu görür', async () => {
    const { home, c } = await env()
    const dir = clone('gone')
    const r = await req(c, home, 'NEO', { repoPath: dir })
    rmSync(join(dir, '.git'), { recursive: true })
    await approve(r.s.approvalId)
    expect(m.count('project', "code = 'NEO'")).toBe(0)
    expect(conns()).toEqual([])
    expect(m.env.db.prepare('SELECT status, result FROM project_request').get()).toEqual({ status: 'failed', result: 'git:invalid_repo_path' })
    expect((m.env.db.prepare("SELECT COUNT(*) AS n FROM notification WHERE title LIKE '%not_a_clone%'").get() as { n: number }).n).toBe(1)
  })

  it('AC-24: connectGit fırlatırsa (enjekte) proje, bağlantı, denetim ve plan belgeleri kalmaz', async () => {
    const { home, c } = await env()
    const dir = clone('inj')
    const r = await req(c, home, 'NEO', { repoPath: dir })
    const spy = vi.spyOn(m.env.services.git, 'connect').mockImplementation(() => { throw new Error('enjekte') })
    await approve(r.s.approvalId)
    spy.mockRestore()
    expect(m.count('project', "code = 'NEO'")).toBe(0)
    expect(m.count('document', "kind = 'plan' AND title = 'Teknik plan'")).toBe(0)
    expect(conns()).toEqual([])
    expect(m.env.auditRows("action = 'createProject' AND record_type = 'project_request'")).toHaveLength(0)
    expect(m.env.db.prepare('SELECT status, result FROM project_request').get()).toEqual({ status: 'failed', result: 'git:invalid_repo_path' })
    expect(m.env.db.inTransaction).toBe(false)
  })

  it('AC-25: aynı repoPath, iki istek: sırayla ve paralel onayda tek proje + tek bağlantı, öbürü failed', async () => {
    for (const mode of ['seri', 'paralel'] as const) {
      const { home, c } = await env()
      const dir = clone('shared')
      const a = await req(c, home, 'AAA', { repoPath: dir })
      const b = await req(c, home, 'BBB', { repoPath: dir })
      expect(a.isError && b.isError, mode).toBe(false)
      if (mode === 'seri') {
        await approve(a.s.approvalId)
        await approve(b.s.approvalId)
      } else {
        await Promise.all([approve(a.s.approvalId), approve(b.s.approvalId)])
      }
      const st = ['AAA', 'BBB'].map((k) => m.count('project', 'code = ?', k))
      expect(st[0]! + st[1]!, mode).toBe(1)
      expect(conns(), mode).toHaveLength(1)
      const states = (m.env.db.prepare('SELECT status FROM project_request ORDER BY status').all() as Array<{ status: string }>).map((x) => x.status)
      expect(states, mode).toEqual(['created', 'failed'])
      await m.close()
      rmSync(root, { recursive: true, force: true })
    }
  })
})

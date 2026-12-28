import { createHmac } from 'node:crypto'
import { asSystem } from '../helpers.js'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { extractIssueKeys } from '../../src/git/service.js'
import { body, problem } from '../work/env.js'
import { git, gitEnv, type GitEnv } from './helpers.js'

let w: GitEnv
afterEach(async () => w?.close())

describe('B4 git okuma (spec-0004 §4)', () => {
  it('commit mesajındaki [KOD-n] anahtarları çıkarılır', () => {
    expect(extractIssueKeys('feat: x [SR-12] ve [SR-3]', '[SR-12] tekrar', 'köşeli yok SR-9', '[kucuk-1]')).toEqual(['SR-12', 'SR-3'])
  })

  it('bağlan → eşitle: commit aynı projenin işine bağlanır, başka projenin anahtarı bağlanmaz; ikinci eşitleme kopya üretmez', async () => {
    w = await gitEnv()
    const a = await w.project('SR')
    const b = await w.project('XY')
    const i1 = await w.issue(a.id, { title: 'Giriş' })
    const other = await w.issue(b.id, { title: 'Başka proje' })
    const repo = w.repo('sr', [`[${i1.key}] login ekranı`, `ilgisiz commit`, `[${other.key}] yanlış proje anahtarı`])

    const c = await w.ceo('PUT', `/projects/${a.id}/git`, { body: { repoPath: repo } })
    expect(c.statusCode, c.body).toBe(200)
    expect(body(c)).toMatchObject({ mode: 'poll', defaultBranch: 'main', isProduct: false, commitCount: 0, lastSyncAt: null })
    expect(body(c).webhookSecret).toBeUndefined()

    const s1 = await w.ceo('POST', `/projects/${a.id}/git/sync`)
    expect(s1.statusCode, s1.body).toBe(200)
    expect(body(s1)).toMatchObject({ commits: 3, newCommits: 3, linked: 1, branches: 1 })
    const s2 = await w.ceo('POST', `/projects/${a.id}/git/sync`)
    expect(body(s2)).toMatchObject({ commits: 3, newCommits: 0, linked: 0 })
    expect(w.count('git_commit')).toBe(3)

    const list = body<{ items: Array<{ subject: string; issues: string[]; branch: string | null }> }>(await w.ceo('GET', `/projects/${a.id}/git/commits`))
    expect(list.items).toHaveLength(3)
    expect(list.items.find((x) => x.subject.includes('login'))!.issues).toEqual([i1.key])
    expect(list.items.find((x) => x.subject.includes('yanlış'))!.issues).toEqual([]) // proje sınırı
    const byIssue = body<{ items: unknown[] }>(await w.ceo('GET', `/projects/${a.id}/git/commits?issue=${i1.key}`))
    expect(byIssue.items).toHaveLength(1)
    expect(body<{ items: Array<{ name: string }> }>(await w.ceo('GET', `/projects/${a.id}/git/branches`)).items.map((x) => x.name)).toEqual(['main'])
    expect(body(await w.ceo('GET', `/projects/${a.id}/git`))).toMatchObject({ commitCount: 3, lastError: null })
    expect(w.env.auditRows("action IN ('connectGit','syncGit')").map((r) => r.action)).toEqual(['connectGit', 'syncGit', 'syncGit'])
  })

  it('yol koruması: git kökü dışı, klon olmayan dizin ve başka projeye bağlı klon reddedilir (ürün/proje depoları karışmaz)', async () => {
    w = await gitEnv()
    const a = await w.project('SR')
    const b = await w.project('XY')
    const repo = w.repo('sr')
    mkdirSync(join(w.root, 'bos'))
    const outside = await w.ceo('PUT', `/projects/${a.id}/git`, { body: { repoPath: '/tmp' } })
    expect([outside.statusCode, problem(outside).errors?.[0]?.message]).toEqual([422, 'outside_git_root'])
    const dotdot = await w.ceo('PUT', `/projects/${a.id}/git`, { body: { repoPath: join(w.root, '..') } })
    expect(dotdot.statusCode).toBe(422)
    const notClone = await w.ceo('PUT', `/projects/${a.id}/git`, { body: { repoPath: join(w.root, 'bos') } })
    expect(problem(notClone).errors?.[0]?.message).toBe('not_a_clone')
    expect((await w.ceo('PUT', `/projects/${a.id}/git`, { body: { repoPath: repo } })).statusCode).toBe(200)
    const dup = await w.ceo('PUT', `/projects/${b.id}/git`, { body: { repoPath: repo } })
    expect([dup.statusCode, problem(dup).subcode]).toEqual([409, 'git_repo_in_use'])
    // ürün deposu işareti ayrı tutulur
    const prod = w.repo('urun')
    const c = await w.ceo('PUT', `/projects/${b.id}/git`, { body: { repoPath: prod, isProduct: true } })
    expect(body(c)).toMatchObject({ isProduct: true })
  })

  it('yetki: ajan bağlantı kuramaz/eşitleyemez (403 + denetim), okuyabilir (read); müşteri görünümünde 404; bağlantı yokken eylem isteği 409', async () => {
    w = await gitEnv()
    const a = await w.project('SR')
    const repo = w.repo('sr')
    expect((await w.ceo('PUT', `/projects/${a.id}/git`, { body: { repoPath: repo } })).statusCode).toBe(200)
    await w.ceo('POST', `/projects/${a.id}/git/sync`)
    const ag = await w.agent('dev', ['read', 'write:approvals'])
    const put = await ag.req('PUT', `/projects/${a.id}/git`, { body: { repoPath: repo } })
    expect([put.statusCode, problem(put).code]).toEqual([403, 'agent_not_allowed'])
    const sync = await ag.req('POST', `/projects/${a.id}/git/sync`)
    expect(sync.statusCode).toBe(403)
    expect(w.env.auditRows("action IN ('connectGit','syncGit') AND result='denied'").length).toBe(2)
    expect((await ag.req('GET', `/projects/${a.id}/git/commits`)).statusCode).toBe(200)
    const noRead = await w.agent('blind', ['write:approvals'])
    expect((await noRead.req('GET', `/projects/${a.id}/git/commits`)).statusCode).toBe(403)
    const scoped = await w.agent('other', ['read'], ['ZZ'])
    expect((await scoped.req('GET', `/projects/${a.id}/git/commits`)).statusCode).toBe(404)
    // bağlantısız proje
    const b = await w.project('XY')
    const req = await ag.req('POST', `/projects/${b.id}/git/actions`, { body: { kind: 'push', branch: 'main' }, headers: { 'idempotency-key': 'k-12345678' } })
    expect([req.statusCode, problem(req).subcode]).toEqual([409, 'git_not_connected'])
  })

  it('okunamayan klon: 409 git_read_failed, hata bağlantı satırında görünür', async () => {
    w = await gitEnv()
    const a = await w.project('SR')
    const repo = w.repo('sr')
    await w.ceo('PUT', `/projects/${a.id}/git`, { body: { repoPath: repo } })
    git(repo, 'branch', '-q', 'x')
    w.env.db.prepare('UPDATE git_connection SET repo_path = ?').run(join(w.root, 'yok'))
    const r = await w.ceo('POST', `/projects/${a.id}/git/sync`)
    expect([r.statusCode, problem(r).subcode]).toEqual([409, 'git_read_failed'])
    expect(body(await w.ceo('GET', `/projects/${a.id}/git`)).lastError).toMatch(/git/)
  })

  it('poll işi: tüm poll bağlantılarını eşitler, biri bozuksa diğerleri sürer', async () => {
    w = await gitEnv()
    const a = await w.project('SR')
    const b = await w.project('XY')
    await w.ceo('PUT', `/projects/${a.id}/git`, { body: { repoPath: w.repo('a') } })
    await w.ceo('PUT', `/projects/${b.id}/git`, { body: { repoPath: w.repo('b') } })
    w.env.db.prepare("UPDATE git_connection SET repo_path = ? WHERE project_id = ?").run(join(w.root, 'yok'), b.id)
    expect(await asSystem(() => w.env.services.git.pollAll())).toEqual({ ok: 1, failed: 1 })
    expect(w.count('git_commit', 'project_id = ?', a.id)).toBe(1)
  })

  it('webhook: HMAC + yalnız yerel kaynak; PR olayı kaydedilir, kötü imza 401, uzak kaynak 403', async () => {
    w = await gitEnv()
    const a = await w.project('SR')
    const i = await w.issue(a.id)
    const c = await w.ceo('PUT', `/projects/${a.id}/git`, { body: { repoPath: w.repo('sr'), mode: 'webhook' } })
    const secret = body(c).webhookSecret as string
    expect(secret).toMatch(/^[0-9a-f]{64}$/)
    expect(body(await w.ceo('GET', `/projects/${a.id}/git`)).webhookSecret).toBeUndefined() // yalnız bir kez
    const payload = JSON.stringify({ pull_request: { number: 7, title: `[${i.key}] giriş`, state: 'open', head: { ref: 'feat/x' }, base: { ref: 'main' }, user: { login: 'dev' }, html_url: 'https://example.test/pr/7' } })
    const sign = (s: string, p: string) => `sha256=${createHmac('sha256', s).update(p).digest('hex')}`
    const send = (sig: string, over: { remoteAddress?: string; event?: string } = {}) =>
      w.env.app.inject({ method: 'POST', url: `/api/v1/projects/${a.id}/git/webhook`, headers: { 'content-type': 'application/json', 'x-github-event': over.event ?? 'pull_request', 'x-tabtab-signature': sig }, payload, remoteAddress: over.remoteAddress ?? '127.0.0.1' })

    expect((await send(sign('yanlis', payload))).statusCode).toBe(401)
    expect((await send(sign(secret, payload), { remoteAddress: '10.9.9.9' })).statusCode).toBe(403)
    expect(w.count('git_pull_request')).toBe(0)
    const ok = await send(sign(secret, payload))
    expect(ok.statusCode, ok.body).toBe(204)
    const pulls = body<{ items: Array<{ number: number; state: string; issues: string[] }> }>(await w.ceo('GET', `/projects/${a.id}/git/pulls`))
    expect(pulls.items).toEqual([expect.objectContaining({ number: 7, state: 'open', issues: [i.key] })])
    // aynı PR kapanınca güncellenir
    const merged = JSON.stringify({ pull_request: { number: 7, title: 't', state: 'closed', merged: true, head: { ref: 'feat/x' }, base: { ref: 'main' }, user: { login: 'dev' } } })
    const r = await w.env.app.inject({ method: 'POST', url: `/api/v1/projects/${a.id}/git/webhook`, headers: { 'content-type': 'application/json', 'x-github-event': 'pull_request', 'x-tabtab-signature': sign(secret, merged) }, payload: merged, remoteAddress: '127.0.0.1' })
    expect(r.statusCode).toBe(204)
    expect(w.count('git_pull_request')).toBe(1)
    expect(w.env.db.prepare('SELECT state FROM git_pull_request').get()).toEqual({ state: 'merged' })
    // poll kipindeki bağlantı webhook kabul etmez
    await w.ceo('PUT', `/projects/${a.id}/git`, { body: { repoPath: w.repo('sr2'), mode: 'poll' } })
    expect((await send(sign(secret, payload))).statusCode).toBe(401)
  })
})

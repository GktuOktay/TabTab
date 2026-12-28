import { createHmac } from 'node:crypto'
import { asSystem } from '../helpers.js'
import { afterEach, describe, expect, it } from 'vitest'
import { aggregateCi, keysIn } from '../../src/git/ci.js'
import type { CiFetcher, RawCheck } from '../../src/git/ports.js'
import { body, etagOf, problem } from '../work/env.js'
import { git, gitEnv, type GitEnv } from './helpers.js'

let w: GitEnv
afterEach(async () => w?.close())

/** Sahte uzak CI: gerçek GitHub'a hiçbir çağrı gitmez. */
class FakeCi implements CiFetcher {
  calls: Array<{ repo: string; sha: string }> = []
  runs = new Map<string, RawCheck[]>()
  checkRuns(repo: string, sha: string): Promise<RawCheck[]> {
    this.calls.push({ repo, sha })
    return Promise.resolve(this.runs.get(sha) ?? [])
  }
}

const sign = (secret: string, payload: string) => `sha256=${createHmac('sha256', secret).update(payload).digest('hex')}`
const SHA = 'a'.repeat(40)

async function hook(projectId: string, secret: string, event: string, payload: unknown, over: { sig?: string; remoteAddress?: string } = {}) {
  const raw = JSON.stringify(payload)
  return w.env.app.inject({ method: 'POST', url: `/api/v1/projects/${projectId}/git/webhook`, headers: { 'content-type': 'application/json', 'x-github-event': event, 'x-tabtab-signature': over.sig ?? sign(secret, raw) }, payload: raw, remoteAddress: over.remoteAddress ?? '127.0.0.1' })
}
const checkRun = (name: string, status: string, conclusion: string | null, msg: string, sha = SHA) => ({ check_run: { name, head_sha: sha, status, conclusion, html_url: `https://example.test/runs/${name}`, head_commit_message: msg } })

describe('WP-11 CI özeti (saf)', () => {
  it('başarısız > çalışıyor > geçti; boş = none; anahtarlar iletiden ve daldan çıkar', () => {
    expect(aggregateCi([])).toBe('none')
    expect(aggregateCi([{ status: 'completed', conclusion: 'success' }, { status: 'completed', conclusion: 'skipped' }])).toBe('passed')
    expect(aggregateCi([{ status: 'completed', conclusion: 'success' }, { status: 'in_progress', conclusion: null }])).toBe('running')
    expect(aggregateCi([{ status: 'in_progress', conclusion: null }, { status: 'completed', conclusion: 'timed_out' }])).toBe('failed')
    expect(keysIn('fix [SR-12] ve [SR-3] ama SR-9 değil')).toEqual(['SR-12', 'SR-3'])
    expect(keysIn('feat/sr-12-login', true)).toEqual(['SR-12'])
  })
})

describe('WP-11 CI sonucu: webhook (yalnız yerel kaynak, HMAC)', () => {
  it('check_run başarısız → işte CI failed, teslim ci=failed ve "delivered" engellenir; düzelince passed ve teslim geçer', async () => {
    w = await gitEnv()
    const p = await w.project('SR')
    const i = await w.issue(p.id, { title: 'Giriş' })
    const secret = body((await w.ceo('PUT', `/projects/${p.id}/git`, { body: { repoPath: w.repo('sr'), mode: 'webhook' } }))).webhookSecret as string
    const del = body(await w.ceo('POST', '/deliveries', { body: { projectId: p.id, title: 'v1', version: '1.0.0', ci: 'passed', issueIds: [i.id] } }))

    expect(body(await w.ceo('GET', `/issues/${i.id}/git`))).toMatchObject({ ci: 'none', checks: [], pulls: [], commits: [] })

    const msg = `[${i.key}] giriş ekranı`
    expect((await hook(p.id, secret, 'check_run', checkRun('build', 'in_progress', null, msg))).statusCode).toBe(204)
    expect(body(await w.ceo('GET', `/issues/${i.id}/git`))).toMatchObject({ ci: 'running', sha: SHA })
    expect(body(await w.ceo('GET', `/deliveries/${del.id}`)).ci).toBe('running')

    expect((await hook(p.id, secret, 'check_run', checkRun('build', 'completed', 'failure', msg))).statusCode).toBe(204)
    expect((await hook(p.id, secret, 'check_run', checkRun('lint', 'completed', 'success', msg))).statusCode).toBe(204)
    const info = body(await w.ceo('GET', `/issues/${i.id}/git`))
    expect(info).toMatchObject({ ci: 'failed', key: i.key })
    expect(info.checks.map((c: { name: string; conclusion: string }) => [c.name, c.conclusion])).toEqual([['build', 'failure'], ['lint', 'success']])
    const d = await w.ceo('GET', `/deliveries/${del.id}`)
    expect(body(d).ci).toBe('failed')
    expect(w.env.db.prepare("SELECT COUNT(*) c FROM notification WHERE title LIKE 'CI başarısız%'").get()).toEqual({ c: 1 })

    // teslim: in_review olur ama delivered, CI geçene dek engellenir
    const review = await w.ceoMatch('PATCH', `/deliveries/${del.id}`, etagOf(d), { status: 'in_review' })
    expect(review.statusCode, review.body).toBe(200)
    const blocked = await w.ceoMatch('PATCH', `/deliveries/${del.id}`, etagOf(review), { status: 'delivered' })
    expect([blocked.statusCode, problem(blocked).subcode]).toEqual([409, 'wrong_stage'])

    // düzeltme: aynı kontrol bu kez geçer → işte ve teslimde passed
    expect((await hook(p.id, secret, 'check_run', checkRun('build', 'completed', 'success', msg))).statusCode).toBe(204)
    expect(body(await w.ceo('GET', `/issues/${i.id}/git`)).ci).toBe('passed')
    const fresh = await w.ceo('GET', `/deliveries/${del.id}`)
    expect(body(fresh).ci).toBe('passed')
    const ok = await w.ceoMatch('PATCH', `/deliveries/${del.id}`, etagOf(fresh), { status: 'delivered' })
    expect(ok.statusCode, ok.body).toBe(200)
    expect(w.env.auditRows("action = 'ingestCi'").length).toBeGreaterThanOrEqual(4)
  })

  it('workflow_run, PR başı ve eşitlenmiş commit ile bağ; yeni sha eskinin yerine geçer', async () => {
    w = await gitEnv()
    const p = await w.project('SR')
    const i = await w.issue(p.id, { title: 'Ödeme' })
    const repo = w.repo('sr', [`[${i.key}] ödeme taslağı`])
    const secret = body(await w.ceo('PUT', `/projects/${p.id}/git`, { body: { repoPath: repo, mode: 'webhook' } })).webhookSecret as string
    await w.ceo('POST', `/projects/${p.id}/git/sync`)
    const real = (w.env.db.prepare('SELECT sha FROM git_commit LIMIT 1').get() as { sha: string }).sha

    // ileti yok: sha eşitlenmiş commit üzerinden işe bağlanır
    const wf = { workflow_run: { name: 'ci', head_sha: real, status: 'completed', conclusion: 'failure', html_url: 'https://example.test/wf/1', head_commit: null } }
    expect((await hook(p.id, secret, 'workflow_run', wf)).statusCode).toBe(204)
    expect(body(await w.ceo('GET', `/issues/${i.id}/git`))).toMatchObject({ ci: 'failed', sha: real })

    // PR: başlıkta anahtar, baş sha'sı kayıtlı; PR üzerinde CI ve geri bağ görünür
    const pr = { pull_request: { number: 9, title: `[${i.key}] ödeme`, state: 'open', head: { ref: 'feat/odeme', sha: 'b'.repeat(40) }, base: { ref: 'main' }, user: { login: 'dev' }, html_url: 'https://example.test/pr/9' } }
    expect((await hook(p.id, secret, 'pull_request', pr)).statusCode).toBe(204)
    expect((await hook(p.id, secret, 'check_run', checkRun('build', 'completed', 'success', '', 'b'.repeat(40)))).statusCode).toBe(204)
    const info = body(await w.ceo('GET', `/issues/${i.id}/git`))
    expect(info.ci).toBe('passed') // en son sha (PR başı) kazanır
    expect(info.pulls).toEqual([{ number: 9, state: 'open', url: 'https://example.test/pr/9', ci: 'passed', untrusted: { title: `[${i.key}] ödeme` } }])
    expect(info.commits).toHaveLength(1)
    // PR birleşince durum geri bağda güncellenir
    const merged = { pull_request: { ...pr.pull_request, state: 'closed', merged: true } }
    expect((await hook(p.id, secret, 'pull_request', merged)).statusCode).toBe(204)
    expect(body(await w.ceo('GET', `/issues/${i.id}/git`)).pulls[0].state).toBe('merged')
  })

  it('güvenlik: kötü imza 401, uzak kaynak 403, bozuk gövde 422; başka projenin işi bağlanmaz; müşteri görünümünde 404', async () => {
    w = await gitEnv()
    const p = await w.project('SR')
    const q = await w.project('XY')
    const other = await w.issue(q.id)
    const mine = await w.issue(p.id)
    const secret = body(await w.ceo('PUT', `/projects/${p.id}/git`, { body: { repoPath: w.repo('sr'), mode: 'webhook' } })).webhookSecret as string
    const ok = checkRun('build', 'completed', 'failure', `[${other.key}] yanlış proje`)
    expect((await hook(p.id, secret, 'check_run', ok, { sig: sign('yanlis', JSON.stringify(ok)) })).statusCode).toBe(401)
    expect((await hook(p.id, secret, 'check_run', ok, { remoteAddress: '10.9.9.9' })).statusCode).toBe(403)
    expect(w.count('git_check_run')).toBe(0)
    expect((await hook(p.id, secret, 'check_run', { check_run: { name: 'x' } })).statusCode).toBe(422)
    expect((await hook(p.id, secret, 'check_run', ok)).statusCode).toBe(204) // sonuç kaydedilir ama yabancı proje işine bağlanmaz
    expect(w.count('git_check_issue')).toBe(0)
    expect(body(await w.ceo('GET', `/issues/${other.id}/git`)).ci).toBe('none')
    expect(body(await w.ceo('GET', `/issues/${mine.id}/git`)).ci).toBe('none')
    // ajan okuyabilir (read), kapsam dışı ajan 404
    const ag = await w.agent('dev', ['read'])
    expect((await ag.req('GET', `/issues/${mine.id}/git`)).statusCode).toBe(200)
    const narrow = await w.agent('narrow', ['read'], ['XY'])
    expect((await narrow.req('GET', `/issues/${mine.id}/git`)).statusCode).toBe(404)
    expect((await w.ceo('PUT', '/me/customer-view', { body: { on: true } })).statusCode).toBe(200)
    expect((await w.ceo('GET', `/issues/${mine.id}/git`)).statusCode).toBe(404)
  })
})

describe('WP-11 CI yoklama (GitHub REST, sahte okuyucu)', () => {
  it('GitHub deposu ayarlanır; yoklama işe bağlı commit sha\'larını sorar, değişimi işler, aynı sonucu tekrar işlemez', async () => {
    const ci = new FakeCi()
    w = await gitEnv(ci)
    const p = await w.project('SR')
    const i = await w.issue(p.id, { title: 'Giriş' })
    const repo = w.repo('sr', [`[${i.key}] giriş`, 'ilgisiz'])
    await w.ceo('PUT', `/projects/${p.id}/git`, { body: { repoPath: repo } })
    await w.ceo('POST', `/projects/${p.id}/git/sync`)
    const real = (w.env.db.prepare("SELECT sha FROM git_commit WHERE subject LIKE '[%' LIMIT 1").get() as { sha: string }).sha

    const noRepo = await w.ceo('POST', `/projects/${p.id}/git/ci/poll`)
    expect([noRepo.statusCode, problem(noRepo).subcode]).toEqual([409, 'github_repo_missing'])
    expect((await w.ceo('PUT', `/projects/${p.id}/git/github`, { body: { githubRepo: 'bad repo' } })).statusCode).toBe(422)
    expect((await w.ceo('PUT', `/projects/${p.id}/git/github`, { body: { githubRepo: 'acme/app' } })).statusCode).toBe(204)

    ci.runs.set(real, [{ name: 'build', status: 'completed', conclusion: 'failure', url: 'https://example.test/r/1' }])
    const a = await w.ceo('POST', `/projects/${p.id}/git/ci/poll`)
    expect(a.statusCode, a.body).toBe(200)
    expect(body(a)).toEqual({ polled: 1, updated: 1 })
    expect(ci.calls).toEqual([{ repo: 'acme/app', sha: real }])
    expect(body(await w.ceo('GET', `/issues/${i.id}/git`))).toMatchObject({ ci: 'failed', sha: real })

    expect(body(await w.ceo('POST', `/projects/${p.id}/git/ci/poll`))).toEqual({ polled: 1, updated: 0 })
    ci.runs.set(real, [{ name: 'build', status: 'completed', conclusion: 'success', url: null }])
    expect(body(await w.ceo('POST', `/projects/${p.id}/git/ci/poll`))).toEqual({ polled: 1, updated: 1 })
    expect(body(await w.ceo('GET', `/issues/${i.id}/git`)).ci).toBe('passed')

    // zamanlanmış iş yolu: pollAll CI'ı da yoklar
    ci.runs.set(real, [{ name: 'build', status: 'in_progress', conclusion: null, url: null }])
    await asSystem(() => w.env.services.git.pollAll())
    expect(body(await w.ceo('GET', `/issues/${i.id}/git`)).ci).toBe('running')

    const ag = await w.agent('dev', ['read', 'write:issues'])
    expect((await ag.req('POST', `/projects/${p.id}/git/ci/poll`)).statusCode).toBe(403)
    expect((await ag.req('PUT', `/projects/${p.id}/git/github`, { body: { githubRepo: 'x/y' } })).statusCode).toBe(403)
  })
})

describe('WP-11 sürüm notu taslağı (F-117)', () => {
  it('iki etiket arası: kapanan işler + birleşen PR + commit; müşteri bölümü yalnız müşteriye görünür işleri içerir; belge iç taslak', async () => {
    w = await gitEnv()
    const p = await w.project('SR')
    const done = await w.issue(p.id, { title: 'Parola sıfırlama' })
    const hidden = await w.issue(p.id, { title: 'İç refaktör' })
    const open = await w.issue(p.id, { title: 'Yarım iş' })
    w.env.db.prepare("UPDATE issue SET status = 'done', visibility = 'customer' WHERE id = ?").run(done.id)
    w.env.db.prepare("UPDATE issue SET status = 'done' WHERE id = ?").run(hidden.id)
    const repo = w.repo('sr', ['ilk'])
    git(repo, 'tag', 'v1.0.0')
    git(repo, 'commit', '-q', '--allow-empty', '-m', `[${done.key}] parola sıfırlama`)
    git(repo, 'commit', '-q', '--allow-empty', '-m', `[${hidden.key}] refaktör (#12)`)
    git(repo, 'commit', '-q', '--allow-empty', '-m', `[${open.key}] başlandı`)
    git(repo, 'tag', 'v1.1.0')
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'v1.1 sonrası')
    const secret = body(await w.ceo('PUT', `/projects/${p.id}/git`, { body: { repoPath: repo, mode: 'webhook' } })).webhookSecret as string
    const pr = { pull_request: { number: 12, title: `[${hidden.key}] refaktör <b>x</b>`, state: 'closed', merged: true, head: { ref: 'feat/r', sha: 'c'.repeat(40) }, base: { ref: 'main' }, user: { login: 'dev' } } }
    expect((await hook(p.id, secret, 'pull_request', pr)).statusCode).toBe(204)

    const r = await w.ceo('POST', `/projects/${p.id}/git/release-notes`, { body: { from: 'v1.0.0', to: 'v1.1.0' } })
    expect(r.statusCode, r.body).toBe(201)
    const out = body(r)
    expect(out).toMatchObject({ from: 'v1.0.0', to: 'v1.1.0', issues: 2, pulls: 1, commits: 3 })
    const doc = body(await w.ceo('GET', `/documents/${out.documentId}`))
    expect(doc).toMatchObject({ kind: 'rapor', status: 'draft', visibility: 'internal' })
    const text = doc.body as string
    const customer = text.split('## Teknik not')[0]!
    expect(customer).toContain('Parola sıfırlama')
    expect(customer).not.toContain('İç refaktör')
    expect(text).toContain(`- ${hidden.key} İç refaktör`)
    expect(text).toContain('- #12 ')
    expect(text).not.toContain('<b>')
    expect(text).not.toContain('Yarım iş') // kapanmamış iş sürüm notuna girmez
    expect(text).not.toContain('v1.1 sonrası') // aralık dışı commit
    expect(w.env.auditRows("action = 'createDoc'")).toHaveLength(1)

    // hatalı ref 422, bağlantısız proje 409, ajan 403
    expect((await w.ceo('POST', `/projects/${p.id}/git/release-notes`, { body: { from: 'v9', to: 'v1.1.0' } })).statusCode).toBe(422)
    expect((await w.ceo('POST', `/projects/${p.id}/git/release-notes`, { body: { from: '--all', to: 'v1.1.0' } })).statusCode).toBe(422)
    const q = await w.project('XY')
    expect((await w.ceo('POST', `/projects/${q.id}/git/release-notes`, { body: { from: 'a', to: 'b' } })).statusCode).toBe(409)
    const ag = await w.agent('dev', ['read', 'write:docs'])
    expect((await ag.req('POST', `/projects/${p.id}/git/release-notes`, { body: { from: 'v1.0.0' } })).statusCode).toBe(403)
  })
})

import { createHmac } from 'node:crypto'
import { asSystem } from '../helpers.js'
import { afterEach, describe, expect, it } from 'vitest'
import type { CiFetcher, RawCheck } from '../../src/git/ports.js'
import { body, etagOf, problem } from '../work/env.js'
import { git, gitEnv, type GitEnv } from '../git/helpers.js'

// spec-0018 REQ-11: git webhook (önce HMAC; arşivli projede geçerli imza 2xx ve yazma yok; kötü imza her durumda 401)
// ve CI yoklaması (arşivli proje atlanır, ağa çıkılmaz, hata sayılmaz).

let w: GitEnv
afterEach(async () => w?.close())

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
const checkRun = (msg: string) => ({ check_run: { name: 'build', head_sha: SHA, status: 'completed', conclusion: 'failure', html_url: 'https://example.test/r/1', head_commit_message: msg } })
const pull = { action: 'opened', pull_request: { number: 7, title: 'x', state: 'open', merged: false, head: { ref: 'f', sha: SHA }, base: { ref: 'main' }, user: { login: 'dev' }, html_url: 'https://example.test/pull/7' } }

const archive = async (id: string) => w.ceoMatch('PATCH', `/projects/${id}`, etagOf(await w.ceo('GET', `/projects/${id}`)), { status: 'archived' })
const unarchive = async (id: string) => w.ceoMatch('PATCH', `/projects/${id}`, etagOf(await w.ceo('GET', `/projects/${id}?includeArchived=true`)), { status: 'active' })
const writes = () => ['git_check_run', 'git_pull_request', 'git_commit', 'git_check_issue'].map((t) => w.count(t))

describe('webhook (REQ-11)', () => {
  it('arşivli projede geçerli imza 2xx ve hiçbir şey yazılmaz; kötü imza 401; arşivden çıkınca olay işlenir', async () => {
    w = await gitEnv()
    const p = await w.project('SR')
    const secret = body(await w.ceo('PUT', `/projects/${p.id}/git`, { body: { repoPath: w.repo('sr'), mode: 'webhook' } })).webhookSecret as string
    await archive(p.id)
    const before = writes()
    const ok = checkRun('[SR-1] x')
    for (const [ev, payload] of [['check_run', ok], ['workflow_run', { workflow_run: {} }], ['pull_request', pull], ['push', {}], ['ping', {}]] as const) {
      const r = await hook(p.id, secret, ev, payload)
      expect(r.statusCode, `${ev}: ${r.body}`).toBe(204)
    }
    expect(writes()).toEqual(before)
    // kötü imza: arşivli durumda da 401 (arşiv durumu sızmaz), kaynak adresi denetimi yerinde
    expect((await hook(p.id, secret, 'check_run', ok, { sig: sign('yanlis', JSON.stringify(ok)) })).statusCode).toBe(401)
    expect((await hook(p.id, secret, 'check_run', ok, { sig: '' })).statusCode).toBe(401)
    expect((await hook(p.id, secret, 'check_run', ok, { remoteAddress: '10.9.9.9' })).statusCode).toBe(403)
    expect(writes()).toEqual(before)
    // arşivden çıkınca aynı olay yazılır
    expect((await unarchive(p.id)).statusCode).toBe(200)
    expect((await hook(p.id, secret, 'check_run', ok)).statusCode).toBe(204)
    expect(w.count('git_check_run')).toBe(before[0]! + 1)
    // etkin projede kötü imza yine 401
    expect((await hook(p.id, secret, 'check_run', ok, { sig: sign('yanlis', JSON.stringify(ok)) })).statusCode).toBe(401)
  })

  it('arşivli projede bağlantı yok/bilinmeyen proje: kötü imza ile 401/404 durum sızdırmaz', async () => {
    w = await gitEnv()
    const p = await w.project('SR') // git bağlantısı yok
    await archive(p.id)
    const raw = { check_run: {} }
    const r = await hook(p.id, 'x', 'check_run', raw, { sig: sign('x', JSON.stringify(raw)) })
    expect(r.statusCode).toBe(401) // bağlantı yok: arşivli olsun olmasın 401
  })
})

describe('CI yoklaması ve sürüm notu (REQ-11)', () => {
  it('pollAll arşivli projeyi atlar (ağ yok, satır yok, hata yok); CEO elle yoklama ve GitHub ayarı 409; arşivden çıkınca yoklanır', async () => {
    const ci = new FakeCi()
    w = await gitEnv(ci)
    const p = await w.project('SR')
    const i = await w.issue(p.id, { title: 'Giriş' })
    const repo = w.repo('sr', [`[${i.key}] giriş`])
    await w.ceo('PUT', `/projects/${p.id}/git`, { body: { repoPath: repo } })
    await w.ceo('POST', `/projects/${p.id}/git/sync`)
    expect((await w.ceo('PUT', `/projects/${p.id}/git/github`, { body: { githubRepo: 'acme/app' } })).statusCode).toBe(204)
    const real = (w.env.db.prepare("SELECT sha FROM git_commit WHERE subject LIKE '[%' LIMIT 1").get() as { sha: string }).sha
    ci.runs.set(real, [{ name: 'build', status: 'completed', conclusion: 'failure', url: null }])
    await archive(p.id)
    const before = writes()
    const r = await asSystem(() => w.env.services.git.pollAll())
    expect(r).toMatchObject({ ok: 0, failed: 0, skipped: [{ projectId: p.id, result: 'skipped:project_archived' }] })
    expect(ci.calls).toEqual([])
    expect(writes()).toEqual(before)
    // elle yoklama / ayar / sürüm notu: 409 project_archived
    for (const [name, res] of [
      ['poll', await w.ceo('POST', `/projects/${p.id}/git/ci/poll`)],
      ['github', await w.ceo('PUT', `/projects/${p.id}/git/github`, { body: { githubRepo: 'acme/other' } })],
      ['release', await w.ceo('POST', `/projects/${p.id}/git/release-notes`, { body: { from: 'HEAD', to: 'HEAD' } })],
    ] as const) {
      expect([name, res.statusCode, res.statusCode === 409 ? problem(res).subcode : undefined], res.body).toEqual([name, 409, 'project_archived'])
    }
    expect(ci.calls).toEqual([])
    expect(writes()).toEqual(before)
    expect((await unarchive(p.id)).statusCode).toBe(200)
    const r2 = await asSystem(() => w.env.services.git.pollAll())
    expect(r2.skipped).toBeUndefined()
    expect(ci.calls.length).toBeGreaterThan(0)
    git(repo, 'status') // depo bozulmadı
  })
})

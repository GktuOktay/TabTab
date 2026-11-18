import { createHmac } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect } from '../support/fixtures.js'
import { projectCode } from '../support/seed.js'

// WP-11 (F-115..F-117): CI sonucu işte ve teslimde, PR geri bağı, sürüm notu taslağı. GitHub'a hiçbir çağrı yok: webhook yerel kaynaktan,
// HMAC imzalı, sahte yük ile gelir.

const GIT_ENV = { PATH: process.env.PATH ?? '', HOME: process.env.E2E_DIR ?? '/tmp', GIT_AUTHOR_NAME: 'Dev', GIT_AUTHOR_EMAIL: 'dev@example.test', GIT_COMMITTER_NAME: 'Dev', GIT_COMMITTER_EMAIL: 'dev@example.test' }
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, env: GIT_ENV, encoding: 'utf8' })

function clone(code: string, messages: string[]): string {
  const dir = join(process.env.E2E_DIR!, 'repos', code.toLowerCase())
  mkdirSync(dir, { recursive: true })
  git(dir, 'init', '-q')
  git(dir, 'checkout', '-q', '-b', 'main')
  for (const m of messages) git(dir, 'commit', '-q', '--allow-empty', '-m', m)
  return dir
}

async function hook(origin: string, projectId: string, secret: string, event: string, payload: unknown): Promise<number> {
  const raw = JSON.stringify(payload)
  const r = await fetch(`${origin}/api/v1/projects/${projectId}/git/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-github-event': event, 'x-tabtab-signature': `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}` }, body: raw })
  return r.status
}

test('WP-11: sahte CI webhook → işte CI Kaldı, teslim ci=failed ve teslim engellenir; düzelince geçer; PR geri bağı görünür', async ({ ceo, api, origin }) => {
  const code = projectCode('GC')
  const p = await api.project(code)
  const issue = (await api.ok(api.call('POST', '/issues', { body: { projectId: p.id, title: `Giriş akışı ${code}` } }))).json as { id: string; key: string }
  const repo = clone(code, ['ilk'])
  const conn = (await api.ok(api.call('PUT', `/projects/${p.id}/git`, { body: { repoPath: repo, mode: 'webhook' } }))).json as { webhookSecret: string }
  const del = (await api.ok(api.call('POST', '/deliveries', { body: { projectId: p.id, title: `v1 ${code}`, version: '1.0.0', ci: 'passed', issueIds: [issue.id] } }))).json as { id: string; key: string }
  const sha = 'd'.repeat(40)
  const msg = `[${issue.key}] giriş akışı`
  const run = (status: string, conclusion: string | null, name = 'build') => ({ check_run: { name, head_sha: sha, status, conclusion, html_url: `https://ci.example.test/${name}`, head_commit_message: msg } })

  // PR geri bağı (başlık + numara + durum) ve CI başarısız.
  expect(await hook(origin, p.id, conn.webhookSecret, 'pull_request', { pull_request: { number: 21, title: `[${issue.key}] giriş akışı`, state: 'open', head: { ref: 'feat/giris', sha }, base: { ref: 'main' }, user: { login: 'dev' }, html_url: 'https://git.example.test/pr/21' } })).toBe(204)
  expect(await hook(origin, p.id, conn.webhookSecret, 'check_run', run('completed', 'failure'))).toBe(204)

  await ceo.goto(`/isler/${issue.key}`)
  await expect(ceo.getByTestId('issue-ci')).toHaveText('CI: Kaldı')
  const code2 = ceo.getByRole('region', { name: 'Kod' })
  await expect(code2.getByRole('link', { name: /#21 giriş akışı/ })).toBeVisible()
  await expect(code2.getByText('Açık', { exact: true })).toBeVisible()
  await expect(code2.getByRole('link', { name: 'build' })).toBeVisible()

  // Teslim: ci=failed, "Teslim edildi" engellenir (CEO bile).
  const d = (await api.ok(api.call('GET', `/deliveries/${del.id}`))).json as { ci: string }
  expect(d.ci).toBe('failed')
  await ceo.goto('/teslimler')
  await expect(ceo.getByText('Kaldı', { exact: true }).first()).toBeVisible()
  const cur = await api.call('GET', `/deliveries/${del.id}`)
  const review = await api.ok(api.call('PATCH', `/deliveries/${del.id}`, { match: cur.etag!, body: { status: 'in_review' } }))
  const blocked = await api.call('PATCH', `/deliveries/${del.id}`, { match: review.etag!, body: { status: 'delivered' } })
  expect(blocked.status).toBe(409)
  expect(blocked.json).toMatchObject({ code: 'rule_violation', subcode: 'wrong_stage' })

  // Düzeltme: CI geçer → iş ve teslim passed, teslim edilebilir; PR birleşir.
  expect(await hook(origin, p.id, conn.webhookSecret, 'check_run', run('completed', 'success'))).toBe(204)
  expect(await hook(origin, p.id, conn.webhookSecret, 'pull_request', { pull_request: { number: 21, title: `[${issue.key}] giriş akışı`, state: 'closed', merged: true, head: { ref: 'feat/giris', sha }, base: { ref: 'main' }, user: { login: 'dev' }, html_url: 'https://git.example.test/pr/21' } })).toBe(204)
  await ceo.goto(`/isler/${issue.key}`)
  await expect(ceo.getByTestId('issue-ci')).toHaveText('CI: Geçti')
  await expect(ceo.getByRole('region', { name: 'Kod' }).getByText('Birleşti', { exact: true })).toBeVisible()
  const fresh = await api.call('GET', `/deliveries/${del.id}`)
  expect(fresh.json.ci).toBe('passed')
  const delivered = await api.call('PATCH', `/deliveries/${del.id}`, { match: fresh.etag!, body: { status: 'delivered' } })
  expect(delivered.status, JSON.stringify(delivered.json)).toBe(200)

  // Kötü imza reddedilir, sonuç değişmez.
  expect(await hook(origin, p.id, 'yanlis-sir', 'check_run', run('completed', 'failure'))).toBe(401)
  expect((await api.ok(api.call('GET', `/issues/${issue.id}/git`))).json.ci).toBe('passed')
  expect((await api.ok(api.call('GET', '/audit/verify'))).json).toMatchObject({ ok: true })
})

test('WP-11: iki etiket arası sürüm notu taslağı belge olarak açılır ve CEO düzenleyebilir', async ({ ceo, api }) => {
  const code = projectCode('RN')
  const p = await api.project(code)
  const a = (await api.ok(api.call('POST', '/issues', { body: { projectId: p.id, title: `Parola sıfırlama ${code}`, visibility: 'customer' } }))).json as { id: string; key: string }
  const repo = clone(code, ['ilk'])
  git(repo, 'tag', 'v1.0.0')
  git(repo, 'commit', '-q', '--allow-empty', '-m', `[${a.key}] parola sıfırlama`)
  git(repo, 'tag', 'v1.1.0')
  await api.ok(api.call('PUT', `/projects/${p.id}/git`, { body: { repoPath: repo } }))
  // İşi kapat (done): CEO taşır.
  const cur = await api.call('GET', `/issues/${a.id}`)
  await api.ok(api.call('POST', `/issues/${a.id}:move`, { match: cur.etag!, body: { status: 'done' } }))

  const r = await api.ok(api.call('POST', `/projects/${p.id}/git/release-notes`, { body: { from: 'v1.0.0', to: 'v1.1.0', title: `Sürüm 1.1 ${code}` } }))
  expect(r.json).toMatchObject({ from: 'v1.0.0', to: 'v1.1.0', issues: 1, commits: 1 })
  const doc = (await api.ok(api.call('GET', `/documents/${r.json.documentId}`))).json as { status: string; body: string; kind: string }
  expect(doc).toMatchObject({ status: 'draft', kind: 'rapor' })
  expect(doc.body).toContain('## Müşteri notu')
  expect(doc.body).toContain(`Parola sıfırlama ${code}`)

  // Taslak belge sayfasında görünür (CEO düzenler/yayımlar).
  await ceo.goto(`/belgeler/${r.json.documentId}`)
  await expect(ceo.getByText(`Sürüm 1.1 ${code}`).first()).toBeVisible()
})

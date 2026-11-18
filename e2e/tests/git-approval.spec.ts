import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect } from '../support/fixtures.js'
import { callTool, idem, mcpClient } from '../support/mcp.js'
import { projectCode } from '../support/seed.js'

// B4 çıkış ölçütü: push/deploy eylemi yalnız WebAuthn onaylı `approval` ile yürür. Ajan MCP'den İSTER (onay doğar, yürütme yok);
// CEO arayüzde passkey ile onaylar → sunucunun SAHTE yürütücüsü çalışır (gerçek git komutu yok); ret yolunda hiç çalışmaz.

const GIT_ENV = { PATH: process.env.PATH ?? '', HOME: process.env.E2E_DIR ?? '/tmp', GIT_AUTHOR_NAME: 'Dev', GIT_AUTHOR_EMAIL: 'dev@example.test', GIT_COMMITTER_NAME: 'Dev', GIT_COMMITTER_EMAIL: 'dev@example.test' }
const calls = (): Array<{ actionId: string; kind: string; params: Record<string, string> }> => {
  const f = join(process.env.E2E_DIR!, 'git-fake-executor.log')
  return existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
}

test('B4: ajan MCP ile push ister → onay görünür → CEO passkey ile onaylar → sahte yürütücü çalışır; ret yolunda çalışmaz', async ({ ceo, api, origin }) => {
  const code = projectCode('GP')
  const p = await api.project(code)
  const repo = join(process.env.E2E_DIR!, 'repos', code.toLowerCase())
  mkdirSync(repo, { recursive: true })
  for (const args of [['init', '-q'], ['checkout', '-q', '-b', 'main'], ['commit', '-q', '--allow-empty', '-m', 'ilk']]) execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd: repo, env: GIT_ENV })
  await api.ok(api.call('PUT', `/projects/${p.id}/git`, { body: { repoPath: repo } }))
  await api.ok(api.call('POST', `/projects/${p.id}/git/sync`))

  const agent = await api.agent(`gitdev-${code.toLowerCase()}-${Date.now() % 100000}`, ['read', 'write:approvals'])
  const c = await mcpClient(origin, agent.token)
  try {
    // Ayrı istemci: SDK, listTools sonrası hata gövdelerini çıktı şemasına karşı doğrular (araç hata sonuçları şemaya uymaz).
    const lister = await mcpClient(origin, agent.token)
    const tools = (await lister.listTools()).tools.map((t) => t.name)
    await lister.close()
    expect(tools).toEqual(expect.arrayContaining(['list_commits', 'request_git_action']))
    expect(tools.some((n) => /execute|run_git|approve/.test(n))).toBe(false)
    const commits = await callTool(c, 'list_commits', { project: code })
    expect(commits.s.items).toHaveLength(1)

    const before = calls().length
    const push = await callTool(c, 'request_git_action', { projectId: p.id, kind: 'push', branch: 'main', idempotencyKey: idem() })
    expect(push.isError, push.text).toBe(false)
    const reject = await callTool(c, 'request_git_action', { projectId: p.id, kind: 'merge', from: 'feat/x', into: 'main', idempotencyKey: idem() })
    expect(reject.isError, reject.text).toBe(false)
    expect(calls().length).toBe(before) // istek yürütmez

    // CEO arayüzünde iki bekleyen onay.
    const ap1 = (await api.ok(api.call('GET', `/approvals/${push.s.approvalId}`))).json
    const ap2 = (await api.ok(api.call('GET', `/approvals/${reject.s.approvalId}`))).json
    await ceo.goto('/onaylar')
    await expect(ceo.getByText(ap1.title)).toBeVisible()
    await expect(ceo.getByText(ap2.title)).toBeVisible()
    expect(calls().length).toBe(before)

    // Onay (passkey) → yürütücü TAM BİR KEZ çalışır.
    await ceo.getByRole('button', { name: `Onayla: ${ap1.title}` }).click()
    await ceo.getByRole('radio', { name: 'Karara bağlanan' }).click()
    await expect(ceo.getByRole('list', { name: 'Onay istekleri' }).getByText(ap1.title)).toBeVisible()
    await expect.poll(() => calls().filter((x) => x.actionId === push.s.actionId).length).toBe(1)
    expect(calls().filter((x) => x.actionId === push.s.actionId)[0]).toMatchObject({ kind: 'push', params: { branch: 'main' } })
    const acts = (await api.ok(api.call('GET', `/projects/${p.id}/git/actions`))).json.items as Array<{ id: string; status: string }>
    expect(acts.find((a) => a.id === push.s.actionId)!.status).toBe('succeeded')
    expect((await callTool(c, 'get_approval', { id: push.s.approvalId })).s.status).toBe('approved')

    // Ret (gerekçeli, passkey) → yürütücü hiç çalışmaz.
    await ceo.getByRole('radio', { name: /^Bekleyen/ }).click()
    await ceo.getByRole('button', { name: `Reddet: ${ap2.title}` }).click()
    const dialog = ceo.getByRole('dialog')
    await dialog.getByLabel('Not (gerekçe)').fill('Önce PR incelemesi.')
    await dialog.getByRole('button', { name: 'Reddet' }).click()
    await expect(dialog).toBeHidden()
    // Pencere kararı beklemeden kapanır: karar sunucuda yazılana kadar (Karara bağlanan listesinde görünene dek) bekle.
    await ceo.getByRole('radio', { name: 'Karara bağlanan' }).click()
    await expect(ceo.getByRole('list', { name: 'Onay istekleri' }).getByText(ap2.title)).toBeVisible()
    const acts2 = (await api.ok(api.call('GET', `/projects/${p.id}/git/actions`))).json.items as Array<{ id: string; status: string }>
    expect(acts2.find((a) => a.id === reject.s.actionId)!.status).toBe('rejected')
    expect(calls().filter((x) => x.actionId === reject.s.actionId)).toHaveLength(0)
    expect((await callTool(c, 'get_approval', { id: reject.s.approvalId })).s.status).toBe('rejected')

    // Denetim zinciri sağlam.
    expect((await api.ok(api.call('GET', '/audit/verify'))).json).toMatchObject({ ok: true })
  } finally {
    await c.close()
  }
})

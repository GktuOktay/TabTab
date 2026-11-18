import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect } from '../support/fixtures.js'
import { agentRest } from '../support/ceo-api.js'
import { callTool, idem, mcpClient } from '../support/mcp.js'
import { projectCode } from '../support/seed.js'

// WP-14 (F-111): onay politikaları. CEO Ayarlar'dan git etiketini passkey ile oturum onayına indirir; ajan etiket ister → oturum onayı yolu
// (passkey sorulmadan onay, yürütücü bir kez); ajan politikayı değiştiremez (403); alt sınırı sabit türler gevşetilemez (422).

const GIT_ENV = { PATH: process.env.PATH ?? '', HOME: process.env.E2E_DIR ?? '/tmp', GIT_AUTHOR_NAME: 'Dev', GIT_AUTHOR_EMAIL: 'dev@example.test', GIT_COMMITTER_NAME: 'Dev', GIT_COMMITTER_EMAIL: 'dev@example.test' }
const calls = (): Array<{ actionId: string; kind: string; params: Record<string, string> }> => {
  const f = join(process.env.E2E_DIR!, 'git-fake-executor.log')
  return existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
}

test('WP-14: CEO etiketi oturum onayına indirir (passkey), ajan etiket ister → passkey\'siz onay; ajan politika değiştiremez; alt sınır 422', async ({ ceo, api, origin }) => {
  const code = projectCode('PL')
  const p = await api.project(code)
  const repo = join(process.env.E2E_DIR!, 'repos', `pol-${code.toLowerCase()}`)
  mkdirSync(repo, { recursive: true })
  for (const args of [['init', '-q'], ['checkout', '-q', '-b', 'main'], ['commit', '-q', '--allow-empty', '-m', 'ilk']]) execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd: repo, env: GIT_ENV })
  await api.ok(api.call('PUT', `/projects/${p.id}/git`, { body: { repoPath: repo } }))
  const agent = await api.agent(`poldev-${code.toLowerCase()}-${Date.now() % 100000}`, ['read', 'write:approvals'])
  const c = await mcpClient(origin, agent.token)
  try {
    // Başlangıç: etiket de passkey ister; ajan okuyabilir ama alt sınırı sabit türler "değiştirilemez".
    const before = await callTool(c, 'get_approval_policy', { project: p.id })
    expect(before.isError, before.text).toBe(false)
    expect(before.s.items.find((x: { kind: string }) => x.kind === 'git_tag')).toMatchObject({ mode: 'webauthn', immutable: false })
    expect(before.s.items.find((x: { kind: string }) => x.kind === 'money')).toMatchObject({ mode: 'webauthn', immutable: true })

    // CEO arayüzü: Ayarlar > Onay politikaları, passkey ile değiştirir.
    await ceo.goto('/ayarlar?t=politikalar')
    const list = ceo.getByRole('list', { name: 'Onay politikaları' })
    // Sekme kodu tembel yüklenir (zod ayrı parça): ilk görünüm yük altında yavaş olabilir.
    await expect(list.getByText('Spec imzası').locator('xpath=ancestor::li').getByText('değiştirilemez')).toBeVisible({ timeout: 40_000 })
    await expect(list.getByText('Para ve ödeme').locator('xpath=ancestor::li').getByRole('button')).toHaveCount(0)
    await ceo.getByRole('button', { name: 'Değiştir: git etiketi (tag)' }).click()
    const dialog = ceo.getByRole('dialog')
    await dialog.getByLabel('Onay kipi').selectOption('session')
    await dialog.getByRole('button', { name: 'Passkey ile kaydet' }).click()
    await expect(dialog).toBeHidden()
    await expect(list.getByText('git etiketi (tag)').locator('xpath=ancestor::li').getByText('Oturum onayı')).toBeVisible()
    expect((await callTool(c, 'get_approval_policy', {})).s.items.find((x: { kind: string }) => x.kind === 'git_tag')).toMatchObject({ mode: 'session', source: 'global' })

    // Ajan etiket ister → oturum onayı yolu: onay doğar, yürütme yok.
    const before1 = calls().length
    const tag = await callTool(c, 'request_git_action', { projectId: p.id, kind: 'tag', tag: `v${Date.now() % 100000}.0.0`, idempotencyKey: idem() })
    expect(tag.isError, tag.text).toBe(false)
    expect(tag.s).toMatchObject({ state: 'requested', authMode: 'session' })
    expect(calls().length).toBe(before1)
    const ap = (await api.ok(api.call('GET', `/approvals/${tag.s.approvalId}`))).json
    expect(ap).toMatchObject({ status: 'pending', authMode: 'session' })

    // Aynı anda push: passkey'siz karar 403 webauthn_required (politika yalnız etiketi gevşetti).
    const push = await callTool(c, 'request_git_action', { projectId: p.id, kind: 'push', branch: 'main', idempotencyKey: idem() })
    const pushAp = await api.call('GET', `/approvals/${push.s.approvalId}`)
    expect(pushAp.json).toMatchObject({ authMode: 'webauthn' })
    const noPasskey = await api.call('POST', `/approvals/${push.s.approvalId}/decide`, { match: pushAp.etag!, body: { decision: 'approved' } })
    expect([noPasskey.status, noPasskey.json.code]).toEqual([403, 'webauthn_required'])

    // CEO arayüzünde etiket onayı (oturum onayı): yürütücü tam bir kez.
    await ceo.goto('/onaylar')
    await ceo.getByRole('button', { name: `Onayla: ${ap.title}` }).click()
    await ceo.getByRole('radio', { name: 'Karara bağlanan' }).click()
    await expect(ceo.getByRole('list', { name: 'Onay istekleri' }).getByText(ap.title)).toBeVisible()
    await expect.poll(() => calls().filter((x) => x.actionId === tag.s.actionId).length).toBe(1)
    expect((await callTool(c, 'get_approval', { id: tag.s.approvalId })).s.status).toBe('approved')

    // Temizlik: bekleyen push onayı paylaşılan Pano kuyruğunu kirletmesin; CEO gerekçeyle reddeder (passkey).
    await ceo.getByRole('radio', { name: /^Bekleyen/ }).click()
    await ceo.getByRole('button', { name: `Reddet: ${pushAp.json.title}` }).click()
    const rej = ceo.getByRole('dialog')
    await rej.getByLabel('Not (gerekçe)').fill('Politika sınaması bitti.')
    await rej.getByRole('button', { name: 'Reddet' }).click()
    await expect(rej).toBeHidden()
    await expect.poll(async () => (await callTool(c, 'get_approval', { id: push.s.approvalId })).s.status).toBe('rejected')

    // Ajan politikayı DEĞİŞTİREMEZ (REST ve araç yok).
    const agentPut = await agentRest(origin, agent.token, 'PUT', '/approval-policies/git_tag', { mode: 'auto', nonce: 'x'.repeat(24), assertion: {} })
    expect([agentPut.status, agentPut.json.code]).toEqual([403, 'agent_not_allowed'])
    const lister = await mcpClient(origin, agent.token)
    expect((await lister.listTools()).tools.map((t) => t.name).filter((n) => /polic/.test(n))).toEqual(['get_approval_policy'])
    await lister.close()

    // Alt sınır: para gevşetilemez (422), push otomatiğe inemez (422); politika aynı kalır.
    for (const [kind, mode] of [['money', 'session'], ['permanent_delete', 'auto'], ['git_push', 'auto']] as const) {
      const s = await api.signed({ subjectType: 'policy', subjectId: `*:${kind}`, bind: { policyMode: mode } })
      const r = await api.call('PUT', `/approval-policies/${kind}`, { body: { mode, ...s } })
      expect([r.status, r.json.code, r.json.errors?.[0]?.message], `${kind}→${mode}`).toEqual([422, 'validation_failed', 'below_floor'])
    }
    expect((await callTool(c, 'get_approval_policy', {})).s.items.find((x: { kind: string }) => x.kind === 'money')).toMatchObject({ mode: 'webauthn' })

    // Politika değişikliği denetlendi ve zincir sağlam.
    const audit = (await api.ok(api.call('GET', '/audit?action=setApprovalPolicy&result=ok'))).json
    expect(audit.items.length).toBeGreaterThanOrEqual(1)
    expect((await api.ok(api.call('GET', '/audit/verify'))).json).toMatchObject({ ok: true })
  } finally {
    // Politika küresel: sonraki koşulara/özelliklere sızmasın diye etiket kipi varsayılana (passkey) döner.
    const s = await api.signed({ subjectType: 'policy', subjectId: '*:git_tag', bind: { policyMode: 'webauthn' } })
    await api.call('PUT', '/approval-policies/git_tag', { body: { mode: 'webauthn', ...s } })
    await c.close()
  }
})

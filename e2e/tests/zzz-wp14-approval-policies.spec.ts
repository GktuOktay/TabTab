import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect } from '../support/fixtures.js'
import { agentRest } from '../support/ceo-api.js'
import { callTool, idem, mcpClient } from '../support/mcp.js'
import { projectCode } from '../support/seed.js'

// WP-14 (F-111; ADR-0008): onay politikaları. Varsayılan oturum onayıdır (passkey zorunlu değil). CEO Ayarlar'dan git etiketini "onay gerekmez"e
// indirip geri alır (oturumla); ajan etiket ister → otomatik / oturum onayı yolu (yürütücü bir kez); ajan politikayı değiştiremez (403);
// alt sınırı olan türler otomatiğe inemez (422).

const GIT_ENV = { PATH: process.env.PATH ?? '', HOME: process.env.E2E_DIR ?? '/tmp', GIT_AUTHOR_NAME: 'Dev', GIT_AUTHOR_EMAIL: 'dev@example.test', GIT_COMMITTER_NAME: 'Dev', GIT_COMMITTER_EMAIL: 'dev@example.test' }
const calls = (): Array<{ actionId: string; kind: string; params: Record<string, string> }> => {
  const f = join(process.env.E2E_DIR!, 'git-fake-executor.log')
  return existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
}

test('WP-14: CEO etiketi onaysıza indirir/geri alır (oturum), ajan etiket ister → otomatik, sonra oturum onayı; ajan politika değiştiremez; alt sınır 422', async ({ ceo, api, origin }) => {
  const code = projectCode('PL')
  const p = await api.project(code)
  const repo = join(process.env.E2E_DIR!, 'repos', `pol-${code.toLowerCase()}`)
  mkdirSync(repo, { recursive: true })
  for (const args of [['init', '-q'], ['checkout', '-q', '-b', 'main'], ['commit', '-q', '--allow-empty', '-m', 'ilk']]) execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd: repo, env: GIT_ENV })
  await api.ok(api.call('PUT', `/projects/${p.id}/git`, { body: { repoPath: repo } }))
  const agent = await api.agent(`poldev-${code.toLowerCase()}-${Date.now() % 100000}`, ['read', 'write:approvals'])
  const c = await mcpClient(origin, agent.token)
  try {
    // Başlangıç: etiket oturum onayı ister (passkey hiçbir yerde varsayılan değil); ajan okuyabilir.
    const before = await callTool(c, 'get_approval_policy', { project: p.id })
    expect(before.isError, before.text).toBe(false)
    expect(before.s.items.find((x: { kind: string }) => x.kind === 'git_tag')).toMatchObject({ mode: 'session', immutable: false })
    expect(before.s.items.find((x: { kind: string }) => x.kind === 'money')).toMatchObject({ mode: 'session', floor: 'session' })
    expect(before.s.items.every((x: { mode: string }) => x.mode !== 'webauthn')).toBe(true)

    // CEO arayüzü: Ayarlar > Onay politikaları, oturumla değiştirir.
    await ceo.goto('/ayarlar?t=politikalar')
    const list = ceo.getByRole('list', { name: 'Onay politikaları' })
    // Sekme kodu tembel yüklenir (zod ayrı parça): ilk görünüm yük altında yavaş olabilir.
    await expect(list.getByText('Spec imzası')).toBeVisible({ timeout: 40_000 })
    await ceo.getByRole('button', { name: 'Değiştir: git etiketi (tag)' }).click()
    const dialog = ceo.getByRole('dialog')
    await dialog.getByLabel('Onay kipi').selectOption('auto')
    await dialog.getByRole('button', { name: 'Kaydet' }).click()
    await expect(dialog).toBeHidden()
    await expect(list.getByText('git etiketi (tag)').locator('xpath=ancestor::li').getByText('Onay gerekmez', { exact: true })).toBeVisible()
    expect((await callTool(c, 'get_approval_policy', {})).s.items.find((x: { kind: string }) => x.kind === 'git_tag')).toMatchObject({ mode: 'auto', source: 'global' })

    // Ajan etiket ister → otomatik: onay anında approved, yürütücü bir kez.
    const before0 = calls().length
    const auto = await callTool(c, 'request_git_action', { projectId: p.id, kind: 'tag', tag: `v${Date.now() % 100000}.1.0`, idempotencyKey: idem() })
    expect(auto.isError, auto.text).toBe(false)
    expect(auto.s).toMatchObject({ state: 'approved', authMode: 'auto' })
    await expect.poll(() => calls().length).toBe(before0 + 1)

    // Geri al: etiket yine oturum onayı.
    await ceo.getByRole('button', { name: 'Değiştir: git etiketi (tag)' }).click()
    await ceo.getByRole('dialog').getByLabel('Onay kipi').selectOption('session')
    await ceo.getByRole('dialog').getByRole('button', { name: 'Kaydet' }).click()
    await expect(ceo.getByRole('dialog')).toBeHidden()
    await expect(list.getByText('git etiketi (tag)').locator('xpath=ancestor::li').getByText('Oturum onayı', { exact: true })).toBeVisible()

    // Ajan etiket ister → oturum onayı yolu: onay doğar, yürütme yok.
    const before1 = calls().length
    const tag = await callTool(c, 'request_git_action', { projectId: p.id, kind: 'tag', tag: `v${Date.now() % 100000}.0.0`, idempotencyKey: idem() })
    expect(tag.isError, tag.text).toBe(false)
    expect(tag.s).toMatchObject({ state: 'requested', authMode: 'session' })
    expect(calls().length).toBe(before1)
    const ap = (await api.ok(api.call('GET', `/approvals/${tag.s.approvalId}`))).json
    expect(ap).toMatchObject({ status: 'pending', authMode: 'session' })

    // Push de oturum onayı; ajan karar VEREMEZ (403), yürütücü çağrılmaz.
    const push = await callTool(c, 'request_git_action', { projectId: p.id, kind: 'push', branch: 'main', idempotencyKey: idem() })
    const pushAp = await api.call('GET', `/approvals/${push.s.approvalId}`)
    expect(pushAp.json).toMatchObject({ authMode: 'session' })
    const agentDecide = await agentRest(origin, agent.token, 'POST', `/approvals/${push.s.approvalId}/decide`, { decision: 'approved' }, { 'if-match': pushAp.etag! })
    expect([agentDecide.status, agentDecide.json.code]).toEqual([403, 'agent_not_allowed'])

    // CEO arayüzünde etiket onayı (oturum onayı): yürütücü tam bir kez.
    await ceo.goto('/onaylar')
    await ceo.getByRole('button', { name: `Onayla: ${ap.title}` }).click()
    await ceo.getByRole('radio', { name: 'Karara bağlanan' }).click()
    await expect(ceo.getByRole('list', { name: 'Onay istekleri' }).getByText(ap.title)).toBeVisible()
    await expect.poll(() => calls().filter((x) => x.actionId === tag.s.actionId).length).toBe(1)
    expect((await callTool(c, 'get_approval', { id: tag.s.approvalId })).s.status).toBe('approved')

    // Temizlik: bekleyen push onayı paylaşılan Pano kuyruğunu kirletmesin; CEO gerekçeyle reddeder.
    await ceo.getByRole('radio', { name: /^Bekleyen/ }).click()
    await ceo.getByRole('button', { name: `Reddet: ${pushAp.json.title}` }).click()
    const rej = ceo.getByRole('dialog')
    await rej.getByLabel('Not (gerekçe)').fill('Politika sınaması bitti.')
    await rej.getByRole('button', { name: 'Reddet' }).click()
    await expect(rej).toBeHidden()
    await expect.poll(async () => (await callTool(c, 'get_approval', { id: push.s.approvalId })).s.status).toBe('rejected')

    // Ajan politikayı DEĞİŞTİREMEZ (REST ve araç yok).
    const agentPut = await agentRest(origin, agent.token, 'PUT', '/approval-policies/git_tag', { mode: 'auto' })
    expect([agentPut.status, agentPut.json.code]).toEqual([403, 'agent_not_allowed'])
    const lister = await mcpClient(origin, agent.token)
    expect((await lister.listTools()).tools.map((t) => t.name).filter((n) => /polic/.test(n))).toEqual(['get_approval_policy'])
    await lister.close()

    // Alt sınır: para, kalıcı silme, spec imzası ve push otomatiğe inemez (422); politika aynı kalır.
    for (const [kind, mode] of [['money', 'auto'], ['permanent_delete', 'auto'], ['spec_sign', 'auto'], ['git_push', 'auto']] as const) {
      const r = await api.call('PUT', `/approval-policies/${kind}`, { body: { mode } })
      expect([r.status, r.json.code, r.json.errors?.[0]?.message], `${kind}→${mode}`).toEqual([422, 'validation_failed', 'below_floor'])
    }
    expect((await callTool(c, 'get_approval_policy', {})).s.items.find((x: { kind: string }) => x.kind === 'money')).toMatchObject({ mode: 'session' })

    // Politika değişikliği denetlendi ve zincir sağlam.
    const audit = (await api.ok(api.call('GET', '/audit?action=setApprovalPolicy&result=ok'))).json
    expect(audit.items.length).toBeGreaterThanOrEqual(1)
    expect((await api.ok(api.call('GET', '/audit/verify'))).json).toMatchObject({ ok: true })
  } finally {
    // Politika küresel: sonraki koşulara/özelliklere sızmasın diye etiket kipi varsayılana (oturum onayı) döner.
    await api.call('PUT', '/approval-policies/git_tag', { body: { mode: 'session' } })
    await c.close()
  }
})

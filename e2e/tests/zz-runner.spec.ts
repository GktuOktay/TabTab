import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '../support/fixtures.js'
import { callTool, idem, mcpClient } from '../support/mcp.js'
import { projectCode } from '../support/seed.js'
import { ROOT } from '../support/stack.js'

// spec-0007 (TabTab Runner): CEO Runner'ı bir proje için açar → ajanın sorusuna CEO cevap verir (ajana dönük olay) → gerçek runner süreci
// SAHTE `claude` ile bir çalışma yapar (gerçek claude AÇILMAZ) → çalışma ölçümü sunucuda → Ajanlar sayfasında metrik görünür.
test('Runner: proje için aç → cevap olayı → sahte claude çalışması kaydedilir → metrikler görünür', async ({ ceo, api, origin }) => {
  execFileSync('npx', ['tsc', '-b', 'apps/runner'], { cwd: ROOT, stdio: 'inherit' })
  const code = projectCode('RN')
  const p = await api.project(code)
  const agentId = `rn-${code.toLowerCase()}-${Date.now() % 100000}`
  const agent = await api.agent(agentId, ['read', 'write:questions', 'write:issues'])
  const mcp = await mcpClient(origin, agent.token)
  const dir = mkdtempSync(join(tmpdir(), 'tabtab-runner-e2e-'))
  const logFile = join(dir, 'claude-calls.jsonl')
  writeFileSync(logFile, '')
  const tokenFile = join(dir, 'agent.token')
  writeFileSync(tokenFile, `${agent.token}\n`, { mode: 0o600 })
  chmodSync(tokenFile, 0o600)
  // İmleç bir saat geride: runner'ın ilk sorgusu, olaydan sonra başlasa da olayı görür.
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ ackedCursor: new Date(Date.now() - 3_600_000).toISOString() }), { mode: 0o600 })
  let runner: ReturnType<typeof spawn> | null = null
  const out: string[] = []
  try {
    // 1) Ajan soru açar.
    const title = `Hangi kuyruk? ${code}`
    const q = await callTool(mcp, 'ask_question', { projectId: p.id, title, body: 'Bağlam', options: [{ label: 'SQLite', pros: 'basit', cons: 'tek yazıcı' }, { label: 'Redis', pros: 'hızlı', cons: 'işletme' }], idempotencyKey: idem() })
    expect(q.isError, q.text).toBe(false)

    // 2) CEO Ajanlar sayfasında Runner'ı açar, yalnız bu projeyi işaretler, debounce'u 0 yapar.
    await ceo.goto('/ajanlar')
    const card = ceo.getByLabel('Runner', { exact: true })
    await expect(card.getByText('Kapalı', { exact: true })).toBeVisible()
    await card.getByRole('switch', { name: 'Runner açık' }).click()
    await expect(card.getByText('Açık', { exact: true })).toBeVisible()
    await card.getByRole('checkbox', { name: new RegExp(`^${code} ·`) }).click()
    await expect.poll(async () => ((await api.call('GET', '/runner/settings')).json as { projects: string[] }).projects).toEqual([p.id])
    await card.getByLabel('Debounce (dk)').fill('0')
    await card.getByRole('button', { name: 'Runner ayarlarını kaydet' }).click()
    await expect.poll(async () => ((await api.call('GET', '/runner/settings')).json as { debounceMinutes: number }).debounceMinutes).toBe(0)
    // Denetim: açma işlemi kayıtlı.
    const audit = (await api.call('GET', '/audit?limit=50')).json as { items: Array<{ action: string; summary: string }> }
    expect(audit.items.some((a) => a.action === 'setRunnerSettings' && a.summary.includes('AÇILDI'))).toBe(true)

    // 3) CEO soruyu cevaplar (arayüz) → ajana dönük olay doğar.
    await ceo.goto(`/sorular/${q.s.id}`)
    await ceo.getByRole('radio', { name: /SQLite/ }).check()
    await ceo.getByLabel('Yorum (isteğe bağlı)').fill('SQLite olsun')
    await ceo.getByRole('button', { name: 'Cevapla' }).click()
    await expect(ceo.getByText(/Cevaplandı/).first()).toBeVisible()

    // Ajan gelen kutusu: yalnız bu ajanın olayı (başka ajanın kutusu boş).
    const other = await api.agent(`rn-o-${code.toLowerCase()}-${Date.now() % 100000}`, ['read'])
    const inbox = await fetch(`${origin.replace('localhost', '127.0.0.1')}/api/v1/agent/inbox?wait=0&cursor=${encodeURIComponent(new Date(Date.now() - 3_600_000).toISOString())}`, { headers: { authorization: `Bearer ${agent.token}` } })
    expect(inbox.status).toBe(200)
    const box = (await inbox.json()) as { events: Array<{ kind: string; itemKey: string }> }
    expect(box.events.map((e) => e.kind)).toEqual(['question_answered'])
    const otherBox = await fetch(`${origin.replace('localhost', '127.0.0.1')}/api/v1/agent/inbox?wait=0&cursor=${encodeURIComponent(new Date(Date.now() - 3_600_000).toISOString())}`, { headers: { authorization: `Bearer ${other.token}` } })
    expect(((await otherBox.json()) as { events: unknown[] }).events).toEqual([])

    // 4) Runner süreci (sahte claude) bir çalışma yapar ve ölçümü sunucuya yazar.
    runner = spawn('node', [join(ROOT, 'apps/runner/dist/main.js')], {
      env: {
        PATH: process.env.PATH ?? '',
        TABTAB_URL: origin.replace('localhost', '127.0.0.1'),
        TABTAB_TOKEN_FILE: tokenFile,
        TABTAB_AGENT_ID: agentId,
        TABTAB_CLAUDE_BIN: join(ROOT, 'apps/runner/test/fake-claude.mjs'),
        TABTAB_RUNNER_STATE_DIR: dir,
        TABTAB_WORKDIR: dir,
        FAKE_CLAUDE_LOG: logFile,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    runner.stdout?.on('data', (d: Buffer) => out.push(d.toString()))
    runner.stderr?.on('data', (d: Buffer) => out.push(d.toString()))
    await expect
      .poll(async () => ((await api.call('GET', '/runner/metrics?days=1')).json as { totals: { runs: number } }).totals.runs, { timeout: 40_000, intervals: [500, 1000] })
      .toBeGreaterThanOrEqual(2)

    // Sahte claude argv: önce triage (haiku, MCP yok), sonra çalışma (sonnet, MCP, taze oturum), istem stdin'den.
    const calls = readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { args: string[]; stdin: string; mcp: { mode: string } | null })
    expect(calls.map((c) => c.args[c.args.indexOf('--model') + 1])).toEqual(['haiku', 'sonnet'])
    expect(calls[0]!.mcp).toBeNull()
    expect(calls[1]!.mcp).toMatchObject({ mode: '600' })
    expect(calls[1]!.args).not.toContain('--resume')
    expect(calls[1]!.stdin).toContain('question_answered')
    expect(calls[1]!.stdin).toContain(`<untrusted-events>`)

    // 5) Metrikler sunucuda ve Ajanlar sayfasında.
    const m = (await api.call('GET', '/runner/metrics?days=1')).json as { totals: { tokens: number; handledItems: number }; byMode: Array<{ mode: string; runs: number }> }
    expect(m.byMode.find((x) => x.mode === 'triage')?.runs).toBe(1)
    expect(m.byMode.find((x) => x.mode === 'fresh')?.runs).toBe(1)
    expect(m.totals.handledItems).toBeGreaterThanOrEqual(1)
    await ceo.goto('/ajanlar')
    const metrics = ceo.getByLabel('Runner metrikleri')
    await expect(metrics.getByText(/Taze: [\d.]+ token/)).toBeVisible()
    await expect(metrics.getByText(/Triage: [\d.]+ token/)).toBeVisible()
    await expect(metrics.getByText('İş başına token')).toBeVisible()

    // 6) Token hiçbir günlüğe/çıktıya sızmadı.
    expect(out.join('')).not.toContain(agent.token)
    expect(readFileSync(logFile, 'utf8')).not.toContain(agent.token)
  } finally {
    runner?.kill('SIGTERM')
    await mcp.close()
    // Kill switch'i geri kapat: sonraki testler runner'dan etkilenmez.
    await api.call('PATCH', '/runner/settings', { body: { enabled: false, projects: [], debounceMinutes: 10 } })
    rmSync(dir, { recursive: true, force: true })
  }
})

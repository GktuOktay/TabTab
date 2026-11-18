import { test, expect } from '../support/fixtures.js'
import { callTool, mcpClient } from '../support/mcp.js'
import { projectCode } from '../support/seed.js'

// WP-4 (F-64, F-102, F-103): ajan MCP ile işi kendisi alır (kilit) → CEO'nun Ajanlar sayfasında YENİLEMEDEN görünür;
// ikinci ajan aynı işi alamaz; iş satırında/ayrıntısında rozet; CEO kilidi zorla bırakır.
test('WP-4: MCP claim_issue → Ajanlar sayfası canlı → rozet → çakışma → zorla bırakma', async ({ ceo, api, origin }) => {
  const code = projectCode('AW')
  const p = await api.project(code)
  const suffix = `${code.toLowerCase()}-${Date.now() % 100000}`
  const idA = `aw-a-${suffix}`
  const idB = `aw-b-${suffix}`
  const a = await api.agent(idA, ['read', 'write:issues'])
  const b = await api.agent(idB, ['read', 'write:issues'])
  const issue = (await api.call('POST', '/issues', { body: { projectId: p.id, title: `Kilitlenecek iş ${code}`, status: 'todo', priority: 'urgent' } })).json as { id: string; key: string }
  const ca = await mcpClient(origin, a.token)
  const cb = await mcpClient(origin, b.token)
  try {
    const sse = ceo.waitForResponse((r) => r.url().includes('/api/v1/events') && r.status() === 200)
    await ceo.goto('/ajanlar')
    await sse
    const card = (id: string) => ceo.getByRole('listitem', { name: `Ajan ${id}` })
    await expect(card(idA)).toBeVisible()
    await expect(card(idA).getByText('Bekliyor', { exact: true })).toBeVisible()

    const avail = await callTool(ca, 'list_available_work', {})
    expect((avail.s.items as Array<{ key: string }>)[0]?.key).toBe(issue.key)

    const got = await callTool(ca, 'claim_issue', { issue: issue.key })
    expect(got.isError, got.text).toBe(false)
    // Sayfa yenilenmeden: durum Aktif, aldığı iş görünür.
    await expect(card(idA).getByText('Aktif', { exact: true })).toBeVisible({ timeout: 3000 })
    await expect(card(idA).getByRole('link', { name: new RegExp(`${issue.key} · Kilitlenecek iş`) })).toBeVisible()

    // İkinci ajan alamaz ve listesinde yok.
    const clash = await callTool(cb, 'claim_issue', { issue: issue.key })
    expect(clash.isError).toBe(true)
    expect(clash.s).toMatchObject({ code: 'rule_violation', subcode: 'claim_conflict' })
    expect((await callTool(cb, 'list_available_work', {})).s.items.map((i: { key: string }) => i.key)).not.toContain(issue.key)

    // İş ayrıntısında rozet.
    await ceo.goto(`/isler/${issue.id}`)
    await expect(ceo.getByLabel(`Kilitli: ${idA}`)).toBeVisible()

    // CEO kilidi zorla bırakır; ajan eski kirayı yenileyemez, ikinci ajan alabilir.
    await ceo.goto('/ajanlar')
    await ceo.getByRole('button', { name: `${issue.key} kilidini bırak` }).click()
    const dlg = ceo.getByRole('dialog')
    await dlg.getByLabel(/Gerekçe/).fill('e2e: takıldı')
    await dlg.getByRole('button', { name: 'Kilidi bırak' }).click()
    await expect(card(idA).getByText('Bekliyor', { exact: true })).toBeVisible({ timeout: 3000 })
    const renew = await callTool(ca, 'renew_claim', { claimId: got.s.claimId })
    expect(renew.s).toMatchObject({ code: 'rule_violation', subcode: 'lease_expired' })
    expect((await callTool(cb, 'claim_issue', { issue: issue.key })).isError).toBe(false)
    await expect(card(idB).getByText('Aktif', { exact: true })).toBeVisible({ timeout: 3000 })
  } finally {
    await ca.close()
    await cb.close()
  }
})

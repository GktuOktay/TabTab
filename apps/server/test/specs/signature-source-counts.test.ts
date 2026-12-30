import { afterEach, expect, it } from 'vitest'
import { ALL_SCOPES, mcpEnv, type McpEnv } from '../mcp/env.js'
import { body } from '../work/env.js'

// spec-0046 AC-6 (sunucu): git projesinin imza bekleyen spec'i sayımlara ve listelere girmez; süzme sunucudadır.
// Kenar çubuğu rozeti, `imza` süzgeci ve iş modeli web paketindedir; `signatureSource` süzgecini ve alanını kullanır.
let m: McpEnv
afterEach(async () => m?.close())

it('özet sayısı, ajanın sahip bekleyen listesi, arşiv önizlemesi ve spec listesi', async () => {
  m = await mcpEnv()
  const tab = await m.project('TT')
  const git = await m.project('GT')
  m.env.db.prepare("UPDATE project SET spec_signature_source = 'git' WHERE id = ?").run(git.id)
  const agent = await m.agent('author', ALL_SCOPES)
  const make = async (projectId: string) => {
    const sp = (await m.spec(projectId, 1)).spec as { id: string }
    expect((await m.submit(sp.id)).statusCode).toBe(200)
    m.env.db.prepare("UPDATE spec SET created_by = 'author' WHERE id = ?").run(sp.id)
    return sp.id
  }
  const inTab = await make(tab.id)
  const inGit = await make(git.id)

  const sigs = Object.fromEntries((body(await m.ceo('GET', '/projects/summary')).items as Array<{ projectId: string; signatures: number }>).map((i) => [i.projectId, i.signatures]))
  expect([sigs[tab.id], sigs[git.id]]).toEqual([1, 0])

  const desk = JSON.stringify(body(await m.ceo('GET', '/agent-work/desk')))
  expect([desk.includes(inTab), desk.includes(inGit)]).toEqual([true, false])
  expect(agent.id).toBe('author')

  const pending = async (id: string) => body(await m.ceo('GET', `/projects/${id}/archive-preview`)).pendingSignatures as number
  expect([await pending(tab.id), await pending(git.id)]).toEqual([1, 0])

  const listed = (body(await m.ceo('GET', '/specs?f.status=awaiting_signature&signatureSource=tabtab')).items as Array<{ id: string }>).map((s) => s.id)
  expect(listed).toEqual([inTab])
  expect((await m.getSpec(inGit)).spec.status).toBe('awaiting_signature')
})

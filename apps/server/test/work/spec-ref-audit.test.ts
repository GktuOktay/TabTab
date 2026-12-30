import { afterEach, describe, expect, it } from 'vitest'
import { mcpEnv, type McpEnv } from '../mcp/env.js'
import { etagOf } from './env.js'

// Spec bağı değişen işin denetim olayı eski ve yeni spec anahtarını taşır.
let m: McpEnv
afterEach(async () => m?.close())

async function setup() {
  m = await mcpEnv()
  const p = await m.project('SR')
  const a = (await m.spec(p.id, 1)).spec as { id: string; key: string }
  const b = (await m.spec(p.id, 1)).spec as { id: string; key: string }
  const issue = await m.issue(p.id, { specRef: a.id })
  return { a, b, issue }
}
const last = (action: string) => JSON.parse(m.env.auditRows(`action = '${action}' AND result = 'ok'`).at(-1)!.payload_json) as Record<string, unknown>

describe('denetim: spec bağı', () => {
  it('tekil güncelleme: eski ve yeni anahtar; kaldırma null yazar; başka alan specRef taşımaz', async () => {
    const { a, b, issue } = await setup()
    const patch = async (body: Record<string, unknown>) => {
      const r = await m.ceoMatch('PATCH', `/issues/${issue.id}`, etagOf(await m.ceo('GET', `/issues/${issue.id}`)), body)
      expect(r.statusCode, r.body).toBe(200)
      return last('updateIssue')
    }
    expect(await patch({ specRef: b.id })).toMatchObject({ changed: ['specRef'], specRef: { from: a.key, to: b.key } })
    expect(await patch({ specRef: null })).toMatchObject({ specRef: { from: b.key, to: null } })
    expect(await patch({ title: 'yeni başlık' })).not.toHaveProperty('specRef')
  })

  it('toplu güncelleme de aynı alanı yazar', async () => {
    const { a, b, issue } = await setup()
    const { version } = m.env.db.prepare('SELECT version FROM issue WHERE id = ?').get(issue.id) as { version: number }
    const r = await m.ceo('POST', '/issues:bulk', { body: { ids: [issue.id], ifVersions: { [issue.id]: version }, patch: { specRef: b.id } } })
    expect(r.statusCode, r.body).toBe(200)
    expect(last('bulkUpdate')).toMatchObject({ specRef: { from: a.key, to: b.key } })
  })
})

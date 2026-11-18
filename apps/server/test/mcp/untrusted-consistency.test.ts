import { afterEach, describe, expect, it } from 'vitest'
import { etagOf } from '../work/env.js'
import { ALL_SCOPES, call, mcpEnv, type McpEnv } from './env.js'

// B-3c tutarlılığı: ajanın (ya da insanın) yazdığı HİÇBİR serbest metin (başlık, ad, etiket, şık, açıklama) `untrusted`
// dışında dönmez: tek kayıt araçları, liste araçları ve get_context. Kanarya metinler her yerde aranır.
let m: McpEnv
afterEach(async () => m?.close())

const C = {
  project: 'KANARYA-PROJE',
  issue: 'KANARYA-IS-BASLIK',
  question: 'KANARYA-SORU-BASLIK',
  option: 'KANARYA-SIK',
  label: 'KANARYA-ETIKET',
  cycle: 'KANARYA-CYCLE',
  module: 'KANARYA-MODUL',
  expectation: 'KANARYA-BEKLENEN',
}

/** `untrusted` alt ağaçları çıkarıldıktan sonra kalan düz alanlar. */
const plain = (v: unknown): string => JSON.stringify(v, (k, x) => (k === 'untrusted' ? undefined : x))

describe('untrusted tutarlılığı (başlıklar ve adlar dahil)', () => {
  it('tek kayıt ve liste araçlarında kanarya metinler yalnız untrusted altında', async () => {
    m = await mcpEnv()
    const p = await m.project('SR', { description: 'AÇIKLAMA', title: C.project })
    const dec = await m.decision(p.id)
    const { spec } = await m.spec(p.id, 1)
    const me = await m.agent('canary-agent', ALL_SCOPES)
    const c = await m.client(me.token)
    const label = (await m.ceo('POST', '/labels', { body: { projectId: p.id, name: C.label, color: '#112233' }, headers: { 'idempotency-key': 'canary-label-1' } })).json() as { id: string }
    await m.ceo('POST', '/cycles', { body: { projectId: p.id, name: C.cycle, start: '2026-02-01', end: '2026-02-07' }, headers: { 'idempotency-key': 'canary-cycle-1' } })
    await m.ceo('POST', '/modules', { body: { projectId: p.id, name: C.module, start: '2026-02-01', end: '2026-02-07' }, headers: { 'idempotency-key': 'canary-module-1' } })
    const issue = await m.issue(p.id, { title: C.issue, labels: [label.id] })
    const ask = await call(c, 'ask_question', { projectId: p.id, title: C.question, options: [{ label: C.option, pros: 'a', cons: 'b' }], idempotencyKey: 'canary-question-1' })
    await m.ceo('POST', '/expectations', { body: { projectId: p.id, title: C.expectation, description: 'x' } })
    void etagOf

    const outputs: Array<[string, unknown]> = []
    const read = async (name: string, args: Record<string, unknown>) => {
      const r = await call(c, name, args)
      expect(r.isError, `${name}: ${JSON.stringify(r.s)}`).toBe(false)
      outputs.push([name, r.s])
      return r
    }
    await read('list_projects', {})
    await read('get_project', { idOrCode: 'SR' })
    await read('list_cycles_modules', { projectId: 'SR' })
    await read('list_issues', { project: 'SR' })
    await read('get_issue', { idOrKey: issue.key })
    await read('get_question', { idOrKey: ask.s.id })
    await read('list_decisions', { project: 'SR' })
    await read('get_decision', { idOrKey: dec.key, project: 'SR' })
    await read('get_spec', { idOrKey: spec.key })
    await read('list_expectations', { project: 'SR' })
    await read('get_context', { projectId: 'SR' })

    for (const [name, out] of outputs) {
      const flat = plain(out)
      for (const [what, canary] of Object.entries(C)) expect(flat, `${name} sızdırdı: ${what}`).not.toContain(canary)
    }
    // ve gerçekten untrusted altında dönüyorlar
    const by = Object.fromEntries(outputs) as Record<string, Record<string, any>> // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(by.list_projects!.items[0].untrusted.title).toBe(C.project)
    expect(by.get_project!.untrusted).toMatchObject({ title: C.project, labels: expect.arrayContaining([expect.objectContaining({ name: C.label })]), cycles: [{ name: C.cycle }], modules: [{ name: C.module }] })
    expect(by.list_cycles_modules!.untrusted).toMatchObject({ labels: expect.arrayContaining([expect.objectContaining({ name: C.label })]), cycles: [{ name: C.cycle }], modules: [{ name: C.module }] })
    expect(by.list_issues!.items.find((i: { key: string }) => i.key === issue.key).untrusted.title).toBe(C.issue)
    expect(by.get_issue!.untrusted.title).toBe(C.issue)
    expect(by.get_question!.untrusted).toMatchObject({ title: C.question, optionNotes: [{ label: C.option }] })
    expect(by.list_expectations!.items[0].untrusted.title).toBe(C.expectation)
    expect(by.get_spec!.untrusted.title).toEqual(expect.any(String))
    expect(by.get_decision!.untrusted.title).toEqual(expect.any(String))
    expect(by.list_decisions!.items[0].untrusted.title).toEqual(expect.any(String))
  })

  it('MCP content özeti (text) serbest metin taşımaz', async () => {
    m = await mcpEnv()
    const p = await m.project('SR')
    const me = await m.agent('canary-agent', ALL_SCOPES)
    const c = await m.client(me.token)
    const issue = await m.issue(p.id, { title: C.issue })
    const r = (await c.callTool({ name: 'get_issue', arguments: { idOrKey: issue.key } })) as { content: Array<{ text: string }> }
    expect(r.content.map((x) => x.text).join('\n')).not.toContain(C.issue)
  })
})

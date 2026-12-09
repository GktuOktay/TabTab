import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { MCP_TOOL_CATALOG } from '@tabtab/api-contract'
import { ACTIONS } from '@tabtab/domain'
import { TOOLS } from '../../src/mcp/tools/index.js'

const GENERATED = new URL('../../../../packages/api-contract/src/mcp-tools.generated.ts', import.meta.url)
const HINT = 'Katalog eski: `npm run gen:mcp-tools -w apps/server` çalıştırıp mcp-tools.generated.ts dosyasını commit edin.'
const GATES = ['spec-critic', 'appsec', 'architecture-board']

type Gen = { renderCatalog: (tools: unknown, actions: unknown) => string }
const loadGen = async (): Promise<Gen> => (await import(/* @vite-ignore */ new URL('../../scripts/gen-mcp-tools.mjs', import.meta.url).href)) as Gen

describe('AC-5 MCP katalog güncelliği', () => {
  it('her araç ACTIONS içinde ve agent:true', () => {
    for (const t of TOOLS) {
      expect(ACTIONS[t.action], t.name).toBeDefined()
      expect(ACTIONS[t.action]!.agent, t.name).toBe(true)
    }
  })

  it('kapı eylemli araç authzAnyGate ya da kapı döndüren authzCtx taşır', () => {
    for (const t of TOOLS.filter((x) => ACTIONS[x.action]?.scope === 'gate')) {
      const ok = t.authzAnyGate !== undefined || t.authzCtx?.({ gate: 'appsec' })?.gate !== undefined
      expect(ok, t.name).toBe(true)
    }
  })

  it(`katalog satırları TOOLS'tan bağımsız hesaplananla eşit. ${HINT}`, () => {
    const expected = TOOLS.map((t) => {
      const def = ACTIONS[t.action]!
      let scope: string = def.scope as string
      if (def.scope === 'gate') scope = t.authzAnyGate ? t.authzAnyGate.map((g) => 'gate:' + g).join('|') : 'gate:*'
      return { name: t.name, title: t.title, action: t.action, write: t.write, scope }
    })
    expect(expected.length).toBeGreaterThan(0)
    const byName = (a: { name: string }, b: { name: string }): number => (a.name < b.name ? -1 : 1)
    expect([...MCP_TOOL_CATALOG].sort(byName)).toEqual([...expected].sort(byName))
    expect(MCP_TOOL_CATALOG.map((r) => r.name).sort()).toEqual(TOOLS.map((t) => t.name).sort())
  })

  it('kapı kapsam dizgeleri beklenen biçimde', () => {
    const find = (n: string) => MCP_TOOL_CATALOG.find((r) => r.name === n)
    expect(find('close_finding')?.scope).toBe(GATES.map((g) => 'gate:' + g).join('|'))
    expect(find('record_gate_result')?.scope).toBe('gate:*')
  })
})

describe('AC-6 bilinen araçlar', () => {
  it('create_project_direct yazar/write:projects; get_agent_guide okur', () => {
    expect(MCP_TOOL_CATALOG.find((r) => r.name === 'create_project_direct')).toMatchObject({ action: 'agentCreateProject', scope: 'write:projects', write: true })
    expect(MCP_TOOL_CATALOG.find((r) => r.name === 'get_agent_guide')?.write).toBe(false)
  })
})

describe('AC-10 üretici deterministik', () => {
  it(`iki çalıştırma bayt eşit ve commitli dosyayla aynı. ${HINT}`, async () => {
    const { renderCatalog } = await loadGen()
    const a = Buffer.from(renderCatalog(TOOLS, ACTIONS))
    const b = Buffer.from(renderCatalog(TOOLS, ACTIONS))
    expect(a.equals(b)).toBe(true)
    expect(a.equals(readFileSync(GENERATED))).toBe(true)
  })
})

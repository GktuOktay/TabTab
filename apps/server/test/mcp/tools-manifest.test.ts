import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { canonicalJson, sha256Hex } from '@tabtab/domain'
import { buildManifest, generateManifest, serializeManifest, listToolsInMemory } from '../../src/cli/tools-manifest.js'
import { TOOLS } from '../../src/mcp/tools/index.js'

const COMMITTED = new URL('../../../../packages/api-contract/mcp-tools.json', import.meta.url)

describe('tools-manifest (AC-19)', () => {
  it('two runs are byte-identical', async () => {
    const a = serializeManifest(await generateManifest())
    const b = serializeManifest(await generateManifest())
    expect(a).toBe(b)
  })
  it('entries match in-memory tools/list and TOOLS names', async () => {
    const listed = await listToolsInMemory()
    const m = buildManifest(listed)
    expect(m.version).toBe(1)
    expect(m.toolCount).toBe(TOOLS.length)
    expect(m.tools.map((t) => t.name)).toEqual(TOOLS.map((t) => t.name).sort())
    for (const t of m.tools) {
      const l = listed.find((x) => x.name === t.name)!
      expect(t.readOnly).toBe(l.annotations?.readOnlyHint === true)
      expect(t.inputSchemaSha).toBe(sha256Hex(canonicalJson(l.inputSchema)))
      const full = { name: l.name, title: l.title, description: l.description, inputSchema: l.inputSchema, outputSchema: l.outputSchema, annotations: l.annotations }
      expect(t.schemaBytes).toBe(Buffer.byteLength(canonicalJson(full), 'utf8'))
    }
    expect(m.totalSchemaBytes).toBe(m.tools.reduce((s, t) => s + t.schemaBytes, 0))
    expect(m.sha256).toBe(sha256Hex(canonicalJson(m.tools)))
  })
  it('committed mcp-tools.json is current (stale names the tool)', async () => {
    const fresh = await generateManifest()
    const committed = JSON.parse(readFileSync(COMMITTED, 'utf8')) as typeof fresh
    const stale = fresh.tools.filter((t) => JSON.stringify(committed.tools.find((c) => c.name === t.name)) !== JSON.stringify(t)).map((t) => t.name)
    const gone = committed.tools.filter((c) => !fresh.tools.some((t) => t.name === c.name)).map((c) => c.name)
    expect([...stale, ...gone], 'stale tools; run: npm run tools:manifest -w apps/server').toEqual([])
    expect(readFileSync(COMMITTED, 'utf8')).toBe(serializeManifest(fresh))
  })
})

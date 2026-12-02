import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { canonicalJson, sha256Hex } from '@tabtab/domain'
import { createMcpServer } from '../mcp/server.js'
import type { Registrar } from '../mcp/registry.js'
import type { ToolsManifest } from './tools-manifest-diff.js'

// AC-19: deterministic manifest of the MCP tool list (spec section 7). Scope-independent: handlers are never called,
// so the registrar is a stub. Output is committed at packages/api-contract/mcp-tools.json.
const noop = (): void => undefined
const STUB = { services: {}, principal: {}, requestId: 'manifest', checkWriteLimit: async () => undefined, log: { error: noop, warn: noop } } as unknown as Registrar

export async function listToolsInMemory(): Promise<Tool[]> {
  const server = createMcpServer(STUB, '0.0.0')
  const client = new Client({ name: 'tools-manifest', version: '0.0.0' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(a), client.connect(b)])
  const out: Tool[] = []
  let cursor: string | undefined
  do {
    const r = await client.listTools(cursor ? { cursor } : undefined)
    out.push(...r.tools)
    cursor = r.nextCursor
  } while (cursor)
  await client.close()
  await server.close()
  return out
}

export function buildManifest(listed: readonly Tool[]): ToolsManifest {
  const tools = listed
    .map((l) => ({
      name: l.name,
      readOnly: l.annotations?.readOnlyHint === true,
      inputSchemaSha: sha256Hex(canonicalJson(l.inputSchema)),
      schemaBytes: Buffer.byteLength(canonicalJson({ name: l.name, title: l.title, description: l.description, inputSchema: l.inputSchema, outputSchema: l.outputSchema, annotations: l.annotations }), 'utf8'),
    }))
    .sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0))
  return { version: 1, toolCount: tools.length, sha256: sha256Hex(canonicalJson(tools)), totalSchemaBytes: tools.reduce((s, t) => s + t.schemaBytes, 0), tools }
}

export async function generateManifest(): Promise<ToolsManifest> {
  return buildManifest(await listToolsInMemory())
}

export const serializeManifest = (m: ToolsManifest): string => `${JSON.stringify(m, null, 2)}\n`

// CLI: node dist/cli/tools-manifest.js [--check] [outPath]
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const check = args.includes('--check')
  const out = args.find((x) => !x.startsWith('--')) ?? fileURLToPath(new URL('../../../../packages/api-contract/mcp-tools.json', import.meta.url))
  const text = serializeManifest(await generateManifest())
  if (check) {
    let cur = ''
    try {
      cur = readFileSync(out, 'utf8')
    } catch {
      /* absent */
    }
    if (cur !== text) {
      const old = cur ? (JSON.parse(cur) as ToolsManifest) : null
      const fresh = JSON.parse(text) as ToolsManifest
      const names = fresh.tools.filter((t) => JSON.stringify(old?.tools.find((o) => o.name === t.name)) !== JSON.stringify(t)).map((t) => t.name)
      const gone = (old?.tools ?? []).filter((o) => !fresh.tools.some((t) => t.name === o.name)).map((o) => o.name)
      console.error(`::error title=MCP tools manifest stale::${[...names, ...gone].join(', ') || 'formatting'}; run: npm run tools:manifest -w apps/server`)
      process.exit(1)
    }
  } else {
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, text)
  }
}

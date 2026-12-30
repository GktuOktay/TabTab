import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { ERROR_CODES, RULE_VIOLATION_SUBCODES } from '@tabtab/api-contract'
import { canonicalJson, sha256Hex } from '@tabtab/domain'
import { DESK_TOOL_NAMES } from './desk.js'
import type { Registrar } from './registry.js'
import { createMcpServer } from './server.js'

// spec-0034 §7: `desk-contract.v1.json`. Depodaki dosya (CLI) ve `GET /api/v1/desk-contract.json` aynı işlevden çıkar.

// Araç listesi kapsamdan bağımsızdır: işleyiciler hiç çağrılmaz, kaydedici sahtedir.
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

const VERSIONING = 'Versioning: adding a tool, an optional field or an error code is a minor version; removing or narrowing anything, or adding a required field, is a major version and needs a new file name.'
const TOOL_ERRORS = 'Tool errors: structuredContent may carry an optional retryAfterSeconds (integer, at least 1), present only on a quota refusal.'

export async function generateContract(): Promise<string> {
  const tools = (await listToolsInMemory())
    .map((t) => ({
      name: t.name,
      title: t.title,
      description: t.description,
      readOnly: t.annotations?.readOnlyHint === true,
      inputSchema: t.inputSchema,
      outputSchema: t.outputSchema,
      deprecated: !DESK_TOOL_NAMES.includes(t.name),
    }))
    .sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0))
  const body = {
    contractVersion: '1.0',
    description: `TabTab desk contract. ${VERSIONING} ${TOOL_ERRORS}`,
    mcpPath: '/mcp/desk',
    restPaths: ['/api/v1/desk-contract.json'],
    errorCodes: ERROR_CODES,
    ruleSubcodes: RULE_VIOLATION_SUBCODES,
    tools,
  }
  return `${JSON.stringify({ ...body, sha256: sha256Hex(canonicalJson(body)) }, null, 2)}\n`
}

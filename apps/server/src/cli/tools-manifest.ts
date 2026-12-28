import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { canonicalJson, sha256Hex } from '@tabtab/domain'
import { generateContract, listToolsInMemory } from '../mcp/contract.js'
import { DESK_TOOL_NAMES } from '../mcp/desk.js'
import type { ToolsManifest } from './tools-manifest-diff.js'

export { listToolsInMemory }

// AC-19: deterministic manifest of the MCP tool list (spec section 7). Output is committed at packages/api-contract/mcp-tools.json,
// with the desk contract (spec-0034) next to it.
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

const CONTRACT_FILE = 'desk-contract.v1.json'
/** REQ-7: yalın setin toplam araç bildirimi tavanı (bayt). */
const DESK_BUDGET = 58_000

const readOrEmpty = (path: string): string => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return ''
  }
}

/** `--check`'in tamamı: bayat bildirim, bayat ya da eksik sözleşme (`outPath`'in klasöründe), yalın set bütçesi. */
export async function checkManifest(manifest: ToolsManifest, outPath: string): Promise<string[]> {
  const errors: string[] = []
  const cur = readOrEmpty(outPath)
  if (cur !== serializeManifest(manifest)) {
    const old = cur ? (JSON.parse(cur) as ToolsManifest) : null
    const names = manifest.tools.filter((t) => JSON.stringify(old?.tools.find((o) => o.name === t.name)) !== JSON.stringify(t)).map((t) => t.name)
    const gone = (old?.tools ?? []).filter((o) => !manifest.tools.some((t) => t.name === o.name)).map((o) => o.name)
    errors.push(`MCP tools manifest stale: ${[...names, ...gone].join(', ') || 'formatting'}; run: npm run tools:manifest -w apps/server`)
  }
  const contract = join(dirname(outPath), CONTRACT_FILE)
  if (readOrEmpty(contract) !== (await generateContract())) errors.push(`desk contract stale or missing: ${contract}; run: npm run tools:manifest -w apps/server`)
  const bytes = manifest.tools.filter((t) => DESK_TOOL_NAMES.includes(t.name)).reduce((s, t) => s + t.schemaBytes, 0)
  if (bytes > DESK_BUDGET) errors.push(`desk tool budget exceeded: ${bytes} bytes, limit ${DESK_BUDGET}`)
  return errors
}

// CLI: node dist/cli/tools-manifest.js [--check] [outPath]
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const check = args.includes('--check')
  const out = args.find((x) => !x.startsWith('--')) ?? fileURLToPath(new URL('../../../../packages/api-contract/mcp-tools.json', import.meta.url))
  const manifest = await generateManifest()
  if (check) {
    const errors = await checkManifest(manifest, out)
    for (const e of errors) console.error(`::error title=MCP tools manifest::${e}`)
    if (errors.length) process.exit(1)
  } else {
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, serializeManifest(manifest))
    writeFileSync(join(dirname(out), CONTRACT_FILE), await generateContract())
  }
}

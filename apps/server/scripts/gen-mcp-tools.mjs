// MCP araç kataloğunu üretir: `npm run gen:mcp-tools -w apps/server` (önce tsc -b). Çıktı: packages/api-contract/src/mcp-tools.generated.ts
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'

const OUT = fileURLToPath(new URL('../../../packages/api-contract/src/mcp-tools.generated.ts', import.meta.url))
const CONTRACT_DIR = fileURLToPath(new URL('../../../packages/api-contract/', import.meta.url))

const scopeOf = (tool, actions) => {
  const def = actions[tool.action]
  if (!def) throw new Error(`${tool.name}: ACTIONS içinde ${tool.action} yok`)
  if (def.scope !== 'gate') return def.scope
  if (tool.authzAnyGate) return tool.authzAnyGate.map((g) => `gate:${g}`).join('|')
  if (tool.authzCtx?.({ gate: 'spec-critic' }).gate) return 'gate:*'
  throw new Error(`${tool.name}: kapı kapsamı belirlenemedi`)
}

/** Saf: TOOLS + ACTIONS -> dosya metni (bayt kararlı: ada göre sıralı). */
export function renderCatalog(tools, actions) {
  const rows = tools
    .map((t) => ({ name: t.name, title: t.title, action: t.action, write: t.write, scope: scopeOf(t, actions) }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  const body = rows.map((r) => `  ${JSON.stringify(r)},`).join('\n')
  return [
    '// ÜRETİLDİ, elle düzenleme. Yeniden üret: npm run gen:mcp-tools -w apps/server',
    "import type { McpToolRow } from './mcp-tools.js'",
    '',
    'export const MCP_TOOL_CATALOG: readonly McpToolRow[] = [',
    body,
    ']',
    '',
  ].join('\n')
}

async function main() {
  const { TOOLS } = await import('../dist/mcp/tools/index.js')
  const { ACTIONS } = await import('@tabtab/domain')
  writeFileSync(OUT, renderCatalog(TOOLS, ACTIONS))
  console.log(`wrote ${OUT}`)
  execFileSync('npx', ['tsc', '-b'], { cwd: CONTRACT_DIR, stdio: 'inherit' })
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main()

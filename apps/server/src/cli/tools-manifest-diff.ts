import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

// AC-20: compares two MCP tool manifests and prints one GitHub notice line (added, removed, changed).
export interface ManifestTool {
  name: string
  readOnly: boolean
  inputSchemaSha: string
  schemaBytes: number
}
export interface ToolsManifest {
  version: 1
  toolCount: number
  sha256: string
  totalSchemaBytes: number
  tools: ManifestTool[]
}
export interface ManifestDiff {
  added: string[]
  removed: string[]
  changed: string[]
  introduced?: number
}

export function diffManifests(base: ToolsManifest | null, head: ToolsManifest): ManifestDiff {
  if (!base) return { added: [], removed: [], changed: [], introduced: head.toolCount }
  const b = new Map(base.tools.map((t) => [t.name, t]))
  const h = new Map(head.tools.map((t) => [t.name, t]))
  const added = [...h.keys()].filter((n) => !b.has(n)).sort()
  const removed = [...b.keys()].filter((n) => !h.has(n)).sort()
  const changed = [...h.keys()].filter((n) => b.has(n) && JSON.stringify(b.get(n)) !== JSON.stringify(h.get(n))).sort()
  return { added, removed, changed }
}

/** One line, or '' when nothing changed. */
export function formatNotice(d: ManifestDiff): string {
  const title = '::notice title=MCP tools changed::'
  if (d.introduced !== undefined) return `${title}manifest introduced (${d.introduced} tools)`
  const parts: string[] = []
  if (d.added.length) parts.push(`added: ${d.added.join(', ')}`)
  if (d.removed.length) parts.push(`removed: ${d.removed.join(', ')}`)
  if (d.changed.length) parts.push(`changed: ${d.changed.join(', ')}`)
  return parts.length ? `${title}${parts.join('; ')}` : ''
}

// CLI: node dist/cli/tools-manifest-diff.js <base.json|-absent> <head.json>
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [basePath, headPath] = process.argv.slice(2)
  if (!basePath || !headPath) {
    console.error('usage: tools-manifest-diff <base.json> <head.json>')
    process.exit(2)
  }
  let base: ToolsManifest | null
  try {
    const raw = readFileSync(basePath, 'utf8')
    base = raw.trim() ? (JSON.parse(raw) as ToolsManifest) : null
  } catch {
    base = null
  }
  const line = formatNotice(diffManifests(base, JSON.parse(readFileSync(headPath, 'utf8')) as ToolsManifest))
  if (line) process.stdout.write(`${line}\n`)
}

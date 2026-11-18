import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// §9.1 / KA-21: MCP modülünde DB ya da Drizzle importu yoktur (ESLint kuralının yanında ikinci katman).
const ROOT = new URL('../../src/mcp', import.meta.url).pathname
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : f.endsWith('.ts') ? [join(dir, f)] : []))

describe('mcp/no-db', () => {
  it('src/mcp içinde drizzle, better-sqlite3, db, repo ya da denetim deposu importu yok', () => {
    const list = files(ROOT)
    expect(list.length).toBeGreaterThan(3)
    const bad = /from\s+['"](?:drizzle-orm[^'"]*|better-sqlite3|[^'"]*\/db\/[^'"]*|[^'"]*\/db|[^'"]*\/work\/repo[^'"]*)['"]/
    for (const f of list) expect(readFileSync(f, 'utf8'), f).not.toMatch(bad)
  })
})

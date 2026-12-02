import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { diffManifests, formatNotice, type ToolsManifest } from '../../src/cli/tools-manifest-diff.js'

const load = (n: string): ToolsManifest => JSON.parse(readFileSync(new URL(`../fixtures/mcp-tools/${n}.json`, import.meta.url), 'utf8')) as ToolsManifest

describe('tools-manifest-diff (AC-20)', () => {
  it('base -> head: delta added, gamma removed, beta changed; exactly one notice line', () => {
    const d = diffManifests(load('base'), load('head'))
    expect(d).toEqual({ added: ['delta'], removed: ['gamma'], changed: ['beta'] })
    const out = formatNotice(d)
    expect(out.split('\n')).toHaveLength(1)
    expect(out.startsWith('::notice title=MCP tools changed::')).toBe(true)
    expect(out).toContain('added: delta')
    expect(out).toContain('removed: gamma')
    expect(out).toContain('changed: beta')
  })
  it('identical manifests -> no notice', () => {
    expect(formatNotice(diffManifests(load('base'), load('base')))).toBe('')
  })
  it('absent base -> single "manifest introduced" notice', () => {
    const out = formatNotice(diffManifests(null, load('head')))
    expect(out).toBe('::notice title=MCP tools changed::manifest introduced (3 tools)')
  })
})

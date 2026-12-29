import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// CB-10: ci.yml dalları ve yayın güvenliği (metin okuması, bağımlılık yok).
const ROOT = resolve(import.meta.dirname, '../../../..')
const ci = readFileSync(resolve(ROOT, '.github/workflows/ci.yml'), 'utf8')
const release = readFileSync(resolve(ROOT, '.github/workflows/release.yml'), 'utf8')

describe('CB-10 ci.yml', () => {
  it('yalnız test dalına push ile çalışır', () => {
    expect(ci).toMatch(/^on:\n {2}push:\n {4}branches: \[test\]\n\n/m)
    expect(ci).not.toMatch(/pull_request/)
  })

  it('dal yorumu yalnız test der', () => {
    expect(ci).toContain('# Dal: yalnız test.')
  })

  it('permissions yalnız contents: read', () => {
    expect(ci).toMatch(/^permissions:\n {2}contents: read\n\n/m)
    expect(ci.match(/^ *permissions:/gm)).toHaveLength(1)
    expect(ci).not.toMatch(/(write|id-token)\s*$/m)
  })

  it('yayın ve imza izi yok', () => {
    for (const forbidden of ['push: true', 'docker/login', 'cosign', 'npm publish', 'packages: write', 'id-token: write']) {
      expect(ci, forbidden).not.toContain(forbidden)
    }
  })

  it('işler yalnız ci, secrets, e2e', () => {
    const jobs = [...ci.matchAll(/^ {2}([a-z0-9_-]+):\n {4}runs-on:/gm)].map((m) => m[1])
    expect(jobs).toEqual(['ci', 'secrets', 'e2e'])
  })
})

describe('CB-10 release.yml', () => {
  it("yalnız tags: ['v*'] ile tetiklenir", () => {
    expect(release).toMatch(/^on:\n {2}push:\n {4}tags: \['v\*'\]\n\n/m)
    expect(release).not.toMatch(/branches:/)
    expect(release).not.toMatch(/pull_request|workflow_dispatch|schedule/)
  })
})

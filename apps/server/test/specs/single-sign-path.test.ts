import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// spec-0046 AC-15 (REQ-15): bir istek en çok bir spec imzalar; imza satırı ve imza işlevi belirli yerlerden çağrılır.
const SRC = fileURLToPath(new URL('../../src/', import.meta.url))
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.ts'))
  .map((f) => ({ path: relative(SRC, join(SRC, f)), text: readFileSync(join(SRC, f), 'utf8') }))
const hits = (re: RegExp) => files.flatMap((f) => [...f.text.matchAll(re)].map(() => f.path)).sort()

describe('spec-0046 AC-15: tek imza yolu', () => {
  it('imza satırını yalnız SpecService.sign ve içe aktarıcı yazar', () => {
    expect([...new Set(hits(/\binsertSignature\(|INSERT INTO signature\b/g))]).toEqual(['specs/repo.ts', 'specs/service.ts', 'transfer/importer.ts'])
    const service = files.find((f) => f.path === 'specs/service.ts')!.text
    const sign = service.slice(service.indexOf('async sign('))
    expect(service.split('insertSignature(').length).toBe(sign.split('insertSignature(').length)
  })

  it('SpecService.sign iki rotanın yolundan ve demo tohumundan çağrılır', () => {
    expect(hits(/\b(?:specSvc|specs)\.sign\(/g)).toEqual(['approvals/service.ts', 'cli/demo-seed.ts', 'specs/routes.ts'])
    expect(hits(/\bapprovals\.decide\(/g)).toEqual(['approvals/routes.ts', 'cli/demo-seed.ts'])
    // Değişken adı ne olursa olsun: istek bağlamıyla yapılan her `.sign(` çağrısı.
    expect(hits(/\.sign\(\s*(?:ctx\b|writeCtx\()/g)).toEqual(['approvals/service.ts', 'cli/demo-seed.ts', 'specs/routes.ts'])
  })

  it('iki rota tek kayıt kimliği alır; MCP imza aracı yoktur', () => {
    const routes = files.filter((f) => f.path.endsWith('routes.ts')).map((f) => f.text).join('\n')
    expect(routes.match(/app\.post\(`\/specs\/:id\(\$\{KEY\}\)\/sign`/g)).toHaveLength(1)
    expect(routes.match(/app\.post\(`\/approvals\/:id\(\$\{KEY\}\)\/decide`/g)).toHaveLength(1)
    expect(hits(/\bname: '[a-z_]*(?:sign_|_sign\b|decide)[a-z_]*'/g).filter((p) => p.startsWith('mcp/'))).toEqual([])
    expect(hits(/\b(?:specs|specSvc)\.sign\b|['"`]sign_spec['"`]|['"`]decide_approval['"`]/g).filter((p) => p.startsWith('mcp/'))).toEqual([])
  })
})

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// spec-0025: TABTAB_SETUP_OPEN_SOURCE verilen her compose dosyası tabtab portunu yalnız 127.0.0.1'e yayınlar.

const ROOT = new URL('../../../../', import.meta.url)
const FILES = ['compose.yaml', 'deploy/compose.yaml', 'deploy/compose.local.yaml']

/** `tabtab:` hizmet bloğu (sonraki hizmete ya da üst düzey anahtara kadar). */
const tabtabBlock = (yaml: string): string => /^ {2}tabtab:\n((?:(?: {4}.*| *#.*|)\n)*)/m.exec(yaml)?.[1] ?? ''

function published(block: string): string[] {
  const m = /^ {4}ports:(.*)\n((?: {6}.*\n)*)/m.exec(block)
  return m ? [...`${m[1]}\n${m[2]}`.matchAll(/["']([^"']+)["']/g)].map((x) => x[1]!) : []
}

describe('compose: kodsuz kurulum adresi', () => {
  const setting = FILES.map((f) => [f, readFileSync(new URL(f, ROOT), 'utf8')] as const).filter(([, y]) => y.includes('TABTAB_SETUP_OPEN_SOURCE:'))

  it('compose.yaml ve deploy/compose.local.yaml değeri 172.30.0.1 verir', () => {
    expect(setting.map(([f]) => f)).toEqual(['compose.yaml', 'deploy/compose.local.yaml'])
    for (const [, y] of setting) expect(tabtabBlock(y)).toMatch(/^ {6}TABTAB_SETUP_OPEN_SOURCE: 172\.30\.0\.1$/m)
  })

  it.each(setting)('%s: tabtab yayını yalnız 127.0.0.1', (_f, yaml) => {
    const ports = published(tabtabBlock(yaml))
    expect(ports.length).toBeGreaterThan(0)
    for (const p of ports) expect(p).toMatch(/^127\.0\.0\.1:/)
    expect(tabtabBlock(yaml)).not.toMatch(/network_mode/)
  })
})

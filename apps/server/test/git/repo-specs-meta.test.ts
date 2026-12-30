import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MAX_SPEC_BYTES, readRepoSpecs } from '../../src/git/repo-specs.js'
import { git } from './helpers.js'

// Depo spec dosyasından başlık ve Status okuma: sonuçlar ve süre.
let dir = ''
afterEach(() => rmSync(dir, { recursive: true, force: true }))

async function read(text: string) {
  dir = mkdtempSync(join(tmpdir(), 'tabtab-meta-'))
  git(dir, 'init', '-q')
  git(dir, 'checkout', '-q', '-b', 'main')
  mkdirSync(join(dir, 'specs'))
  writeFileSync(join(dir, 'specs/a.md'), text)
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'spec')
  const started = performance.now()
  const [item] = (await readRepoSpecs(dir, 'main')).items
  return { title: item!.title, status: item!.status, ms: performance.now() - started }
}

const long = 'u'.repeat(230)

describe('depo spec başlığı ve durumu', () => {
  it.each([
    ['düz', '# Başlık\n- Status: approved\n', 'Başlık', 'approved'],
    ['CRLF', '# Başlık\r\n- Status: approved\r\n', 'Başlık', 'approved'],
    ['sondaki boşluk ve sekme', '#   Başlık  iki \t \n- Status: \t approved \t\n', 'Başlık  iki', 'approved'],
    ['boş durum', '# Başlık\n- Status:   \nsonraki\n', 'Başlık', null],
    ['200 karakter kesimi ve uzun durum', `# ${long}\n- Status: ${'x'.repeat(41)}\n`, 'u'.repeat(200), null],
    ['boş başlık satırı atlanır', '# \n## alt\n# Asıl\n', 'Asıl', null],
  ])('%s', async (_name, text, title, status) => {
    expect(await read(text)).toMatchObject({ title, status })
  })

  const pad = ' '.repeat(MAX_SPEC_BYTES - 64)
  it.each([
    ['başlık satırı', `# a${pad}b\n`, 'a'.padEnd(200), null],
    ['durum satırı', `- Status: a${pad}b\n`, null, null],
  ])('dosya sınırına yakın %s 1 saniyenin çok altında okunur', async (_name, text, title, status) => {
    const got = await read(text)
    expect(got).toMatchObject({ title, status })
    expect(got.ms).toBeLessThan(1000)
  })
})

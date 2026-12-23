import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Spec 0021 CB-14: rehber metinleri, başlık çapaları, ADR ve yığın betiği/yorumlarının varlığı.
const root = new URL('../../../../', import.meta.url)
const read = (p: string): string => readFileSync(new URL(p, root), 'utf8')

describe('0021 yedek rehberi (CB-14)', () => {
  const kurulum = read('docs/kilavuz/kurulum.md')

  it('kurulum.md: #yedek ve #geri-yukleme çapaları, komutlar, uyarılar', () => {
    expect(kurulum).toMatch(/\{#yedek\}/)
    expect(kurulum).toMatch(/\{#geri-yukleme\}/)
    expect(kurulum).toContain('docker compose exec tabtab node apps/server/dist/cli.js backup')
    expect(kurulum).toContain('docker compose stop tabtab')
    expect(kurulum).toContain('restore /backups/daily-YYYYMMDD.full.age --identity /tmp/age-identity')
    expect(kurulum).toContain('--accept-loss --accept-unexplained')
    expect(kurulum).toContain('/tmp/yedek.age:ro')
    expect(kurulum).toContain('docker compose cp tabtab:/backups/')
    expect(kurulum).toMatch(/1\.1\.0 ve öncesinde[^\n]*yoktur/)
    expect(kurulum).toMatch(/aynı diskte/)
    expect(kurulum).toMatch(/kaybedersen yedekler açılamaz/)
    expect(kurulum).toContain('chown 10001')
  })

  it('sss, gecis, deploy README, KURULUM, compose, mimari: dosyalar yok / aynı disk / anahtar uyarısı', () => {
    for (const [p, re] of [
      ['docs/kilavuz/sss.md', /1\.1\.0 ve öncesinde[^\n]*yoktur/],
      ['docs/kilavuz/gecis.md', /1\.1\.0 ve öncesinde[^\n]*yoktur/],
      ['deploy/README.md', /1\.1\.0 ve öncesinin yedeklerinde[^\n]*YOK/],
      ['deploy/host/KURULUM.md', /1\.1\.0 ve öncesinin yedeklerinde[^\n]*yoktur/],
      ['compose.yaml', /1\.1\.0 ve öncesinde dosyalar yedekte YOK/],
      ['docs/mimari/backend-mimarisi.md', /1\.1\.0 ve öncesinin yedeklerinde dosyalar yoktur/],
    ] as const) expect(read(p), p).toMatch(re)
    expect(read('docs/kilavuz/sss.md')).toMatch(/\{#yedek-geri\}/)
    expect(read('docs/kilavuz/gecis.md')).toMatch(/\{#yedek\}/)
    expect(read('deploy/README.md')).toContain('chown 10001')
    expect(read('docs/mimari/backend-mimarisi.md')).toContain('ADR-0011')
  })

  it('ADR-0011 var; manifest v1, ad türleri, reddedilen seçenekler, çıkış yolu', () => {
    expect(existsSync(new URL('docs/mimari/ADR-0011-yedek-bicimi.md', root))).toBe(true)
    const adr = read('docs/mimari/ADR-0011-yedek-bicimi.md')
    for (const t of ['formatVersion', '.files.age', 'Ortak havuz', '.tabtab', 'zip64', '`full`', '`partial`', '`db`']) expect(adr, t).toContain(t)
  })

  it('rehberde sır değeri ve gerçek ad yok', () => {
    for (const p of ['docs/kilavuz/kurulum.md', 'deploy/README.md', 'docs/mimari/ADR-0011-yedek-bicimi.md']) expect(read(p), p).not.toMatch(/AGE-SECRET-KEY-1[0-9A-Z]{20,}/)
  })
})

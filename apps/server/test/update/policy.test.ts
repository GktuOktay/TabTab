import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { COSIGN_ISSUER, cosignVerifyArgs, identityRegexp, matchesPolicy, parseImage, PolicyError } from '../../src/update/policy.js'

const REPO = 'acme/tabtab-masa'
const GOOD = `https://github.com/${REPO}/.github/workflows/release.yml@refs/tags/v1.4.0`
const DIGEST = `sha256:${'a'.repeat(64)}`

describe('B4 güncelleme politikası: sabit cosign kimliği (§13 risk)', () => {
  it('yalnız bu deponun release.yml iş akışı, yalnız v* etiketi, yalnız GitHub OIDC kabul edilir', () => {
    expect(matchesPolicy(REPO, GOOD, COSIGN_ISSUER)).toBe(true)
    expect(matchesPolicy(REPO, `${GOOD.replace('v1.4.0', 'v2.0.0-rc.1')}`, COSIGN_ISSUER)).toBe(true)
    const bad: Array<[string, string, string]> = [
      ['başka (fork) depo', GOOD.replace('acme/', 'evil/'), COSIGN_ISSUER],
      ['başka iş akışı', GOOD.replace('release.yml', 'ci.yml'), COSIGN_ISSUER],
      ['dal ref', GOOD.replace('refs/tags/v1.4.0', 'refs/heads/main'), COSIGN_ISSUER],
      ['etiket v ile başlamıyor', GOOD.replace('v1.4.0', '1.4.0'), COSIGN_ISSUER],
      ['etiket sonuna eklenti', `${GOOD}/../x`, COSIGN_ISSUER],
      ['depo adı nokta enjeksiyonu', GOOD.replace('acme/tabtab-masa', 'acme/tabtabXmasa'), COSIGN_ISSUER],
      ['yanlış sağlayıcı', GOOD, 'https://accounts.google.com'],
      ['önek hilesi', `https://github.com.evil.test/${GOOD.slice('https://github.com/'.length)}`, COSIGN_ISSUER],
    ]
    for (const [name, id, iss] of bad) expect(matchesPolicy(REPO, id, iss), name).toBe(false)
  })

  it('cosign argümanları sabit politikayı taşır; sorgu yok, ortamdan gevşetme yok', () => {
    const a = cosignVerifyArgs(`ghcr.io/acme/tabtab-masa/tabtab@${DIGEST}`, REPO)
    expect(a).toEqual(['verify', `ghcr.io/acme/tabtab-masa/tabtab@${DIGEST}`, '--certificate-identity-regexp', identityRegexp(REPO), '--certificate-oidc-issuer', 'https://token.actions.githubusercontent.com'])
    expect(a.join(' ')).not.toMatch(/insecure|ignore-tlog|--key/)
    expect(() => identityRegexp('acme')).toThrow(PolicyError)
    expect(() => identityRegexp('a/b/../c')).toThrow(PolicyError)
  })

  it('imaj başvurusu: yalnız digest ile sabit, yalnız bu deponun ghcr imajı', () => {
    expect(parseImage(`ghcr.io/acme/tabtab-masa/tabtab@${DIGEST}`, REPO)).toEqual({ name: 'ghcr.io/acme/tabtab-masa/tabtab', digest: DIGEST })
    for (const [img, code] of [
      ['ghcr.io/acme/tabtab-masa/tabtab:v1.4.0', 'not_pinned'],
      [`ghcr.io/acme/tabtab-masa/tabtab:latest@${DIGEST}`, 'not_pinned'],
      [`ghcr.io/evil/tabtab-masa/tabtab@${DIGEST}`, 'image_repo_mismatch'],
      [`docker.io/acme/tabtab-masa/tabtab@${DIGEST}`, 'image_repo_mismatch'],
      [`ghcr.io/acme/tabtab-masa/other@${DIGEST}`, 'image_repo_mismatch'],
      ['ghcr.io/acme/tabtab-masa/tabtab@sha256:abc', 'not_pinned'],
    ] as const) expect(() => parseImage(img, REPO), img).toThrow(expect.objectContaining({ code }))
  })

  it('deploy/stack içindeki verify() aynı kimliği ve sağlayıcıyı kullanır (iki kopya sapmasın)', () => {
    const stack = readFileSync(new URL('../../../../deploy/stack', import.meta.url), 'utf8')
    expect(stack).toContain(`ISSUER="${COSIGN_ISSUER}"`)
    // bash çift tırnak içinde `\\.` → regex `\.`; aynı kural iki yerde yazılı
    expect(stack).toContain('\\\\.github/workflows/release\\\\.yml@refs/tags/v[0-9]+\\\\.[0-9]+\\\\.[0-9]+([-+][0-9A-Za-z.-]+)?')
    expect(identityRegexp(REPO)).toContain('\\.github/workflows/release\\.yml@refs/tags/v[0-9]+\\.[0-9]+\\.[0-9]+([-+][0-9A-Za-z.-]+)?')
  })

  it('güncelleyici modülü git bağlantısından bağımsızdır (Masa güncelleme kanalı proje repolarıyla karışmaz)', () => {
    for (const f of ['policy.ts', 'updater.ts', 'adapters.ts', 'service.ts']) {
      const src = readFileSync(new URL(`../../src/update/${f}`, import.meta.url), 'utf8')
      expect(src, f).not.toMatch(/from '\.\.\/git\/(service|cli|ports)/)
    }
    expect(readFileSync(new URL('../../src/updater-cli.ts', import.meta.url), 'utf8')).not.toMatch(/git\//)
  })
})

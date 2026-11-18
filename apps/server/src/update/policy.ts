// Güncelleme doğrulama politikası (spec-0004 §5.1, mimari §13 "cosign kimliği" riski). SABİTTİR: yapılandırma, ortam
// değişkeni ya da komut satırı bayrağı bu değerleri değiştiremez. Yalnız depo adı (`TABTAB_REPO`, CEO'nun release.env'i) girer;
// iş akışı yolu, ref biçimi ve OIDC sağlayıcısı koddadır. `deploy/stack` içindeki `verify()` ile aynı kural
// (test/update/policy.test.ts ikisini karşılaştırır).

export const COSIGN_ISSUER = 'https://token.actions.githubusercontent.com'
export const WORKFLOW_PATH = '.github/workflows/release.yml'
/** Yalnız korumalı `v*` etiketinden üretilmiş imza kabul edilir (release.yml + tag ruleset). */
export const TAG_REF_PATTERN = 'refs/tags/v[0-9]+\\.[0-9]+\\.[0-9]+([-+][0-9A-Za-z.-]+)?'
export const REPO_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/
export const DIGEST_RE = /^sha256:[0-9a-f]{64}$/

const escapeRe = (s: string): string => s.replace(/[.[\\*^$()+?{|]/g, '\\$&')

export class PolicyError extends Error {
  constructor(
    readonly code: 'bad_repo' | 'bad_image' | 'image_repo_mismatch' | 'not_pinned',
    message: string,
  ) {
    super(message)
    this.name = 'PolicyError'
  }
}

/** `cosign verify --certificate-identity-regexp` değeri. */
export function identityRegexp(repo: string): string {
  if (!REPO_RE.test(repo)) throw new PolicyError('bad_repo', `TABTAB_REPO 'sahip/repo' biçiminde olmalı: ${repo}`)
  return `^https://github\\.com/${escapeRe(repo)}/${escapeRe(WORKFLOW_PATH)}@${TAG_REF_PATTERN}$`
}

/** Politikanın tek yorumu: sertifika kimliği + OIDC sağlayıcısı beklenenle eşleşiyor mu (sahte cosign ve testler bunu kullanır). */
export function matchesPolicy(repo: string, identity: string, issuer: string): boolean {
  return issuer === COSIGN_ISSUER && new RegExp(identityRegexp(repo)).test(identity)
}

/** `cosign verify` argümanları (görüntü başvurusu hariç sabit). */
export function cosignVerifyArgs(image: string, repo: string): string[] {
  return ['verify', image, '--certificate-identity-regexp', identityRegexp(repo), '--certificate-oidc-issuer', COSIGN_ISSUER]
}

/** İmaj başvurusu: `ghcr.io/<repo küçük harf>/tabtab@sha256:<64 hex>`; etiket kabul edilmez, başka kayıt defteri/imaj reddedilir. */
export function parseImage(image: string, repo: string): { name: string; digest: string } {
  const m = /^([a-z0-9./_-]+)@(sha256:[0-9a-f]{64})$/.exec(image)
  if (!m) throw new PolicyError('not_pinned', 'İmaj digest ile sabit olmalı (…@sha256:<64 hex>); etiket kabul edilmez.')
  const expected = `ghcr.io/${repo.toLowerCase()}/tabtab`
  if (m[1] !== expected) throw new PolicyError('image_repo_mismatch', `İmaj ${expected} olmalı.`)
  return { name: m[1]!, digest: m[2]! }
}

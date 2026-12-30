import type { GateName, SignatureSourced, Spec } from '@tabtab/domain'
import type { SpecView } from '../../repo'

/** İmza ekranında kapı yazarı: token önekinden ajan ve token bulunur (yalnız http'de token vardır). */
export interface GateWriter {
  gate: GateName
  tokenId: string
  /** `tt_agent_01J9…` biçimli önek; bulunamazsa id'nin sonu. */
  prefix: string
  agent: string | null
  /** Aynı token başka bir kapıyı ya da spec sürümünü de yazmış (KR-1 uyarı rozeti). */
  shared: boolean
}

/**
 * KR-1 / KA-35: kapı bağımsızlığı OS düzeyinde garanti değildir. Rozet ve genel uyarı sunucunun hesapladığı
 * `gateIndependence` ve `sharedTokenGates` alanlarından okunur (istemci türetmez); ajan adı da sunucudan (`gateAgents`),
 * token öneki yalnız ajan listesinden (token iptal edilmiş olsa da ad görünür).
 */
export function gateWriters(spec: Pick<SpecView, 'gateTokens' | 'gateAgents' | 'sharedTokenGates'>, accounts: Array<{ id: string; tokens: Array<{ id: string; prefix: string }> }>): GateWriter[] {
  const entries = Object.entries(spec.gateTokens ?? {}) as Array<[GateName, string]>
  return entries.map(([gate, tokenId]) => {
    const acc = accounts.find((a) => a.tokens.some((t) => t.id === tokenId))
    const tok = acc?.tokens.find((t) => t.id === tokenId)
    return { gate, tokenId, prefix: tok?.prefix ?? `…${tokenId.slice(-6)}`, agent: spec.gateAgents?.[gate] ?? acc?.id ?? null, shared: spec.sharedTokenGates?.includes(gate) ?? false }
  })
}

/** Genel KR-1 uyarısı: sunucu `independent` demedikçe gösterilir. */
export const needsOsNotice = (spec: Pick<SpecView, 'gateIndependence'>): boolean => spec.gateIndependence !== undefined && spec.gateIndependence !== 'independent'

/** Önceki imzalı sürüm (geçmişteki en yeni düşen imza). */
/** Önceki imzalı sürüm: yalnız bu sürümden ESKİ bir sürümün düşmüş imzası sayılır (ilk sürümde ya da aynı sürüm etiketinde "imza düştü" denmez). */
export const previousSigned = (spec: Pick<SpecView, 'signatureHistory' | 'version' | 'versionN'>) =>
  spec.versionN > 1 ? ([...spec.signatureHistory].reverse().find((h) => h.version !== spec.version) ?? null) : null


/** Imza kartı: kapı raporunun SHA-256 öneki (AC-15). Sunucu karma yoksa `reportSha256` anahtarını hiç göndermez; null/boş da eksik sayılır. */
export function gateReportHash(g: { reportSha256?: string | null }): { prefix: string | null; missing: boolean } {
  const h = g.reportSha256
  return typeof h === 'string' && h.length > 0 ? { prefix: h.slice(0, 12), missing: false } : { prefix: null, missing: true }
}

/** TabTab imzası bekleyen spec (spec-0046 REQ-7): `git` kaynaklı projenin spec'i sayılmaz; alan yoksa `tabtab`. */
export const awaitsTabtab = (s: Pick<Spec, 'status'> & SignatureSourced): boolean => s.status === 'awaiting_signature' && s.signatureSource !== 'git'

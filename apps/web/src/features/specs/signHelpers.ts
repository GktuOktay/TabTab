import type { GateName } from '@tabtab/domain'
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
 * KR-1: kapı bağımsızlığı OS düzeyinde garanti değildir. Kapıyı yazan token spec sürümünü yazan token'la ya da
 * başka bir kapının token'ıyla aynıysa rozet çıkar; ayrıca tüm token'lar aynı OS kullanıcısındadır (genel uyarı).
 */
export function gateWriters(spec: Pick<SpecView, 'gateTokens' | 'authorTokenId'>, accounts: Array<{ id: string; tokens: Array<{ id: string; prefix: string }> }>): GateWriter[] {
  const entries = Object.entries(spec.gateTokens ?? {}) as Array<[GateName, string]>
  return entries.map(([gate, tokenId]) => {
    const acc = accounts.find((a) => a.tokens.some((t) => t.id === tokenId))
    const tok = acc?.tokens.find((t) => t.id === tokenId)
    const shared = spec.authorTokenId === tokenId || entries.some(([g, t]) => g !== gate && t === tokenId)
    return { gate, tokenId, prefix: tok?.prefix ?? `…${tokenId.slice(-6)}`, agent: acc?.id ?? null, shared }
  })
}

/** Önceki imzalı sürüm (geçmişteki en yeni düşen imza). */
export const previousSigned = (spec: Pick<SpecView, 'signatureHistory'>) => spec.signatureHistory.at(-1) ?? null


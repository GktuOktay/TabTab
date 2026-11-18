import { AddPenpotLinkInput, PenpotConfig, PenpotLink, PenpotLinkList, z } from '@tabtab/api-contract'
import { HttpClient } from '../../repo/http-client'
import type { Result } from '../../repo/types'

// WP-9: Penpot bağlantıları için ince REST istemcisi. Yalnız http modunda anlamlıdır; mock modunda bileşen hiçbir şey çizmez.
// Küçük resim aynı origin'den (`thumbnailUrl`) gelir; tarayıcı Penpot'a hiç gitmez (CSP `img-src 'self'` korunur).

export type PenpotLinkT = z.infer<typeof PenpotLink>
export type PenpotConfigT = z.infer<typeof PenpotConfig>
export type AddPenpotLinkT = z.infer<typeof AddPenpotLinkInput>
export type PenpotRecordTypeT = AddPenpotLinkT['recordType']

export interface PenpotApi {
  config(): Promise<Result<PenpotConfigT>>
  list(recordType: PenpotRecordTypeT, recordId: string): Promise<Result<PenpotLinkT[]>>
  add(input: AddPenpotLinkT): Promise<Result<PenpotLinkT>>
  remove(id: string): Promise<Result<null>>
}

export function createPenpotApi(client: HttpClient): PenpotApi {
  return {
    config: () => client.request('GET', '/penpot/config', { schema: PenpotConfig }),
    async list(recordType, recordId) {
      const r = await client.request('GET', `/penpot/links?recordType=${recordType}&recordId=${encodeURIComponent(recordId)}`, { schema: PenpotLinkList })
      return r.ok ? { ok: true, data: r.data.items } : r
    },
    add: (input) => client.request('POST', '/penpot/links', { body: input, schema: PenpotLink }),
    remove: (id) => client.request('DELETE', `/penpot/links/${id}`),
  }
}

let shared: PenpotApi | undefined
/** Uygulama tekili (CSRF mağazası ana istemciyle ortak). */
export const penpotApi = (): PenpotApi => (shared ??= createPenpotApi(new HttpClient({ baseUrl: import.meta.env.VITE_API_BASE })))

/** Yalnız http(s) adresine bağ verilir (sunucu zaten normalleştirir; savunma amaçlı ikinci denetim). */
export const safeHref = (u: string): string | null => {
  try {
    const p = new URL(u)
    return p.protocol === 'http:' || p.protocol === 'https:' ? p.href : null
  } catch {
    return null
  }
}

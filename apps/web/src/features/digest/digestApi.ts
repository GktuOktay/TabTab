import { DigestThisWeek, DigestView, GenerateDigestResult, type z } from '@tabtab/api-contract'
import { HttpClient } from '../../repo/http-client'
import type { Result } from '../../repo/types'

// Haftalık CEO özeti için ince REST istemcisi. Yalnız http modunda çağrılır (özet sunucuda üretilir; mock modunda yoktur).

export type ThisWeekT = z.infer<typeof DigestThisWeek>
export type DigestViewT = z.infer<typeof DigestView>
export type DigestDataT = DigestViewT['data']
export type GenerateResultT = z.infer<typeof GenerateDigestResult>

export interface DigestApi {
  thisWeek(): Promise<Result<ThisWeekT>>
  get(id: string): Promise<Result<DigestViewT>>
  /** Verilmezse içinde bulunulan hafta; `refresh` varsa mevcut özet yeniden hesaplanır. */
  generate(input?: { week?: string; refresh?: boolean }): Promise<Result<GenerateResultT>>
}

export function createDigestApi(client: HttpClient): DigestApi {
  return {
    thisWeek: () => client.request('GET', '/digests/this-week', { schema: DigestThisWeek }),
    get: (id) => client.request('GET', `/digests/${encodeURIComponent(id)}`, { schema: DigestView }),
    generate: (input = {}) => client.request('POST', '/digests:generate', { body: input, schema: GenerateDigestResult }),
  }
}

let shared: DigestApi | undefined
/** Uygulama tekili (CSRF mağazası ana istemciyle ortak). */
export const digestApi = (): DigestApi => (shared ??= createDigestApi(new HttpClient({ baseUrl: import.meta.env.VITE_API_BASE })))

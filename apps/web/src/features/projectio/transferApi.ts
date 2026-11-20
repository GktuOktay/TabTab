import { ImportProjectResult, type z } from '@tabtab/api-contract'
import { HttpClient } from '../../repo/http-client'
import { DATA_SOURCE } from '../../repo'
import type { Result } from '../../repo/types'

// Proje taşıma (dışa/içe aktarma) için ince REST istemcisi. Yalnız http modunda çalışır (arşivi sunucu üretir ve doğrular).

export type ImportResultT = z.infer<typeof ImportProjectResult>

export interface TransferApi {
  /** İndirme bağlantısı (oturum çerezi ile GET). */
  exportUrl(projectId: string): string
  importProject(file: File, code?: string): Promise<Result<ImportResultT>>
}

export function createTransferApi(client: HttpClient): TransferApi {
  return {
    exportUrl: (id) => client.urlFor(`/projects/${encodeURIComponent(id)}/export`),
    importProject(file, code) {
      const form = new FormData()
      form.append('file', file, file.name)
      if (code) form.append('code', code)
      return client.request('POST', '/projects:import', { form, schema: ImportProjectResult })
    },
  }
}

let shared: TransferApi | undefined
export const transferApi = (): TransferApi | null => (DATA_SOURCE === 'http' ? (shared ??= createTransferApi(new HttpClient({ baseUrl: import.meta.env.VITE_API_BASE }))) : null)

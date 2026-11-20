import { ImportSession, TransferJob, z } from '@tabtab/api-contract'
import { HttpClient } from '../../repo/http-client'
import type { Result } from '../../repo/types'

// Ayarlar > Taşıma istemcisi (spec-0008). Sözleşme (zod) ister: TransferTab tembel yüklenir (zodConfig.ts), ana pakete girmez.

export type Job = z.infer<typeof TransferJob>
export type ImportSessionT = z.infer<typeof ImportSession>
export type Analysis = ImportSessionT['analysis']
export type GroupAnalysis = Analysis['groups'][number]
export type Action = GroupAnalysis['options'][number]
export interface MappingInput {
  projectId: string
  action: Action
  newCode?: string
}

export interface TransferApi {
  startExport(body: { projects: string[] | 'all'; passphrase?: string; unencrypted?: boolean }): Promise<Result<Job>>
  upload(file: File, passphrase?: string): Promise<Result<ImportSessionT>>
  apply(importId: string, body: { mappings: MappingInput[]; dryRun: boolean; confirmMerge: boolean }): Promise<Result<Job>>
  discard(importId: string): Promise<Result<null>>
  /** Dışa aktarma işini (SSE; yoksa yoklama) izler; iş bitince (`done`/`failed`) kendiliğinden durur. Döndürülen işlev izlemeyi bırakır. */
  watch(kind: 'exports' | 'imports', id: string, onJob: (j: Job) => void): () => void
  /** Tarayıcıyı tek kullanımlık indirme adresine götürür. */
  downloadUrl(path: string): string
}

const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '/api/v1'

export function createTransferApi(client: HttpClient): TransferApi {
  const jobPath = (kind: 'exports' | 'imports', id: string): string => (kind === 'exports' ? `/exports/${encodeURIComponent(id)}` : `/imports/${encodeURIComponent(id)}/job`)
  return {
    // Parola gövdede gider; Idempotency-Key (yanıt önbelleği) gizli içeren uçlarda gönderilmez.
    startExport: (body) => client.request('POST', '/exports', { body, schema: TransferJob, secret: true }),
    upload(file, passphrase) {
      const form = new FormData()
      form.append('file', file, file.name)
      if (passphrase) form.append('passphrase', passphrase)
      return client.request('POST', '/imports', { form, schema: ImportSession, secret: true })
    },
    apply: (importId, body) => client.request('POST', `/imports/${encodeURIComponent(importId)}/apply`, { body, schema: TransferJob, secret: true }),
    discard: (importId) => client.request('DELETE', `/imports/${encodeURIComponent(importId)}`, {}),
    watch(kind, id, onJob) {
      let stopped = false
      let es: EventSource | null = null
      let timer: ReturnType<typeof setTimeout> | null = null
      const handle = (data: unknown): boolean => {
        const p = TransferJob.safeParse(data)
        if (!p.success) return false
        onJob(p.data)
        return p.data.state !== 'running'
      }
      const poll = async (): Promise<void> => {
        if (stopped) return
        const r = await client.request('GET', jobPath(kind, id), { schema: TransferJob })
        if (stopped) return
        if (r.ok) {
          onJob(r.data)
          if (r.data.state !== 'running') return
        }
        timer = setTimeout(() => void poll(), 1000)
      }
      if (typeof EventSource === 'undefined') void poll()
      else {
        es = new EventSource(client.urlFor(kind === 'exports' ? `/exports/${encodeURIComponent(id)}/events` : `/imports/${encodeURIComponent(id)}/events`))
        for (const ev of ['progress', 'done', 'failed']) {
          es.addEventListener(ev, (m) => {
            let d: unknown
            try {
              d = JSON.parse((m as MessageEvent<string>).data)
            } catch {
              return
            }
            if (handle(d)) es?.close()
          })
        }
        // Akış koparsa yoklamaya düşülür (iş sunucuda sürer).
        es.onerror = () => {
          es?.close()
          es = null
          if (!stopped) void poll()
        }
      }
      return () => {
        stopped = true
        es?.close()
        if (timer) clearTimeout(timer)
      }
    },
    downloadUrl: (path) => `${BASE.replace(/\/api\/v1$/, '').replace(/\/$/, '')}${path}`,
  }
}

let shared: TransferApi | undefined
export const transferApi = (): TransferApi => (shared ??= createTransferApi(new HttpClient({ baseUrl: import.meta.env.VITE_API_BASE })))

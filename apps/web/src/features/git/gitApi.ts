import { GitAction, GitBranch, GitCommit, GitConnection, GitPull, GitSyncResult, RepoSpecFile, RepoSpecItem, RepoSpecList, UpdateStatus, z } from '@tabtab/api-contract'
import { HttpClient } from '../../repo/http-client'
import type { Result } from '../../repo/types'

// B4 git sekmesi ve Ayarlar > Güncelleme için ince REST istemcisi (spec-0004 §7). Yalnız http modunda anlamlıdır; CSRF belirteci
// ana HttpRepo ile paylaşılır (sessionStorage + BroadcastChannel). Mock modunda sekmeler "yalnız sunucu modunda" der.

export type GitConnectionT = z.infer<typeof GitConnection>
export type GitCommitT = z.infer<typeof GitCommit>
export type GitBranchT = z.infer<typeof GitBranch>
export type GitPullT = z.infer<typeof GitPull>
export type GitActionT = z.infer<typeof GitAction>
export type GitSyncResultT = z.infer<typeof GitSyncResult>
export type RepoSpecItemT = z.infer<typeof RepoSpecItem>
export type RepoSpecListT = z.infer<typeof RepoSpecList>
export type RepoSpecFileT = z.infer<typeof RepoSpecFile>
export type UpdateStatusT = z.infer<typeof UpdateStatus>

export interface ConnectInput {
  repoPath: string
  mode: 'poll' | 'webhook'
  isProduct: boolean
}

/** D-2: salt okunur depo spec görünümü. GitApi'de isteğe bağlı: yoksa bölüm gösterilmez. */
export interface RepoSpecsApi {
  repoSpecs(projectId: string): Promise<Result<RepoSpecListT>>
  repoSpecFile(projectId: string, path: string): Promise<Result<RepoSpecFileT>>
}

export interface GitApi extends Partial<RepoSpecsApi> {
  /** Bağlantı yoksa `data: null`. */
  connection(projectId: string): Promise<Result<GitConnectionT | null>>
  connect(projectId: string, input: ConnectInput): Promise<Result<GitConnectionT>>
  sync(projectId: string): Promise<Result<GitSyncResultT>>
  commits(projectId: string): Promise<Result<GitCommitT[]>>
  branches(projectId: string): Promise<Result<GitBranchT[]>>
  pulls(projectId: string): Promise<Result<GitPullT[]>>
  actions(projectId: string): Promise<Result<GitActionT[]>>
  updateStatus(): Promise<Result<UpdateStatusT>>
}

const items = <T extends z.ZodType>(s: T) => z.strictObject({ items: z.array(s) })

export function createGitApi(client: HttpClient): GitApi {
  const list = async <T extends z.ZodType>(path: string, s: T): Promise<Result<Array<z.infer<T>>>> => {
    const r = await client.request<{ items: Array<z.infer<T>> }>('GET', path, { schema: items(s) as never })
    return r.ok ? { ok: true, data: r.data.items } : r
  }
  return {
    async connection(id) {
      const r = await client.request('GET', `/projects/${id}/git`, { schema: GitConnection })
      if (r.ok) return { ok: true, data: r.data }
      return r.status === 404 ? { ok: true, data: null } : r
    },
    connect: (id, input) => client.request('PUT', `/projects/${id}/git`, { body: { ...input, defaultBranch: 'main' }, schema: GitConnection, secret: true }),
    sync: (id) => client.request('POST', `/projects/${id}/git/sync`, { schema: GitSyncResult }),
    commits: (id) => list(`/projects/${id}/git/commits?limit=50`, GitCommit),
    branches: (id) => list(`/projects/${id}/git/branches`, GitBranch),
    pulls: (id) => list(`/projects/${id}/git/pulls`, GitPull),
    actions: (id) => list(`/projects/${id}/git/actions`, GitAction),
    repoSpecs: (id) => client.request('GET', `/projects/${id}/git/specs`, { schema: RepoSpecList }),
    repoSpecFile: (id, path) => client.request('GET', `/projects/${id}/git/specs/file?path=${encodeURIComponent(path)}`, { schema: RepoSpecFile }),
    updateStatus: () => client.request('GET', '/system/update', { schema: UpdateStatus }),
  }
}

let shared: GitApi | undefined
/** Uygulama tekili (CSRF mağazası ana istemciyle ortak). */
export const gitApi = (): GitApi => (shared ??= createGitApi(new HttpClient({ baseUrl: import.meta.env.VITE_API_BASE })))

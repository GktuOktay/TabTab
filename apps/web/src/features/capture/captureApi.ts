import { CaptureCreated, IssueGitInfo, type z } from '@tabtab/api-contract'
import { HttpClient } from '../../repo/http-client'
import type { Result } from '../../repo/types'

// WP-10/WP-11 ince REST istemcisi: hızlı yakalama ve işin CI/PR görünümü. Yalnız http modunda anlamlıdır; CSRF belirteci ana
// HttpRepo ile paylaşılır (sessionStorage + BroadcastChannel), git sekmesindeki `gitApi` ile aynı desen.

export type CaptureCreatedT = z.infer<typeof CaptureCreated>
export type IssueGitInfoT = z.infer<typeof IssueGitInfo>

export type CaptureKindT = 'issue' | 'expectation' | 'note'
export interface CaptureInput {
  projectId: string
  kind: CaptureKindT
  text: string
  context: { route: string; recordType?: 'issue' | 'question' | 'document' | 'spec' | 'decision' | 'delivery'; recordRef?: string; selectedText?: string }
}

export interface CaptureApi {
  create(input: CaptureInput): Promise<Result<CaptureCreatedT>>
  issueGit(issueRef: string): Promise<Result<IssueGitInfoT>>
}

export function createCaptureApi(client: HttpClient): CaptureApi {
  return {
    create: (input) => client.request('POST', '/captures', { body: input, schema: CaptureCreated }),
    issueGit: (ref) => client.request('GET', `/issues/${encodeURIComponent(ref)}/git`, { schema: IssueGitInfo }),
  }
}

let shared: CaptureApi | undefined
export const captureApi = (): CaptureApi => (shared ??= createCaptureApi(new HttpClient({ baseUrl: import.meta.env.VITE_API_BASE })))

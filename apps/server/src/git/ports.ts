// Git portları (spec-0004 §4). Okuma ve yürütme ayrı arayüzlerdir: okuyucu YALNIZ okur (ağ yok, yazma yok);
// yürütücüye yalnız `GitService.runApproved` ulaşır ve yalnız WebAuthn onaylı `approval` sonrası çağırır.

export interface RawCommit {
  sha: string
  author: string
  authoredAt: string
  subject: string
  body: string
  branch: string | null
}

export interface RawBranch {
  name: string
  headSha: string
}

export interface GitReader {
  branches(repoPath: string): Promise<RawBranch[]>
  log(repoPath: string, opts: { limit: number }): Promise<RawCommit[]>
}

export type GitActionKind = 'push' | 'merge' | 'tag' | 'deploy'

export interface GitRun {
  actionId: string
  kind: GitActionKind
  /** Sunucunun doğruladığı parametreler (`GitRef` kuralı); ajan metni değil. */
  params: Record<string, string>
  repoPath: string
}

export interface GitRunResult {
  ok: boolean
  /** Kısa, gizli içermeyen çıktı (≤ 2000 karakter). */
  output: string
}

export interface GitExecutor {
  run(a: GitRun): Promise<GitRunResult>
}

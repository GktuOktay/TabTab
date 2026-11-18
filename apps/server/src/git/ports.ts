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
  /** `from..to` aralığındaki commit'ler (yeniden eskiye); sürüm notu için. Ref adları çağıran tarafından `GitRef` ile doğrulanmıştır. */
  range(repoPath: string, from: string, to: string, opts: { limit: number }): Promise<RawCommit[]>
}

/** CI kontrolü (GitHub check-run alt kümesi). */
export interface RawCheck {
  name: string
  status: 'queued' | 'in_progress' | 'completed'
  conclusion: string | null
  url: string | null
}

/** Uzak CI sonucu okuyucu (WP-11). Yalnız okur; üretimde GitHub REST (`ci-github.ts`), testte sahte. */
export interface CiFetcher {
  checkRuns(githubRepo: string, sha: string): Promise<RawCheck[]>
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

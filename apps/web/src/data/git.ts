import type { CommitRef, PullRequestRef, Repository } from '@tabtab/domain'
import { useStore } from '../mocks/store'
import { DATA_SOURCE } from '../repo'

const NO_REPOS: Repository[] = []
const NO_PRS: PullRequestRef[] = []
const NO_COMMITS: CommitRef[] = []

/** Git verisi B2'de sunucuya taşınır; http modunda boştur (ekranlar "yakında (B2)" gösterir), mock modunda store'dadır. */
function useMockGit() {
  const repositories = useStore((s) => s.repositories)
  const pullRequests = useStore((s) => s.pullRequests)
  const commits = useStore((s) => s.commits)
  return { repositories, pullRequests, commits }
}
function useHttpGit() {
  return { repositories: NO_REPOS, pullRequests: NO_PRS, commits: NO_COMMITS }
}
export const useGit: () => { repositories: Repository[]; pullRequests: PullRequestRef[]; commits: CommitRef[] } = DATA_SOURCE === 'http' ? useHttpGit : useMockGit

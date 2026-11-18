import type { Counts } from '@tabtab/domain'
import { computeCounts, type VisibilityOpts } from './selectors'
import type { MockStore } from './store'

/** Hook olmadan sayaç hesabı (testler için); useCounts ile aynı kural (`computeCounts`). */
export function selectCountsFor(s: Pick<MockStore, 'questions' | 'approvals' | 'expectations' | 'notifications'>, opts: VisibilityOpts = { customerView: false }): Counts {
  return computeCounts(s, opts)
}

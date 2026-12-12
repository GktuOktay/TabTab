import { useMemo } from 'react'
import { useQueries } from '@tanstack/react-query'
import type { Issue } from '@tabtab/domain'
import { useDecisions, useIssues, useQuestions, useRefs } from '../../data'
import { keys } from '../../data/keys'
import { DATA_SOURCE, repo, type SpecView } from '../../repo'
import { linkedIssuesOf } from './mocks'

export interface SpecLink {
  key: string
  title: string
  to: string
  /** Başka projedeki arşivli kayıt: düz metin + etiket (spec-0018 D-5). */
  archived?: boolean
}
export interface SpecRelated {
  links: { from: SpecLink[]; to: SpecLink[] }
  issues: Issue[]
}

const EMPTY: SpecRelated = { links: { from: [], to: [] }, issues: [] }
/** Bağlı iş kartı en çok bu kadar iş çözer (tek tek `GET /issues/{id}`); fazlası "Bağlı işler" sayısına yansımaz. */
const MAX_ISSUES = 50

function useMockSpecRelated(spec: SpecView | undefined): SpecRelated {
  const tasks = useIssues().data
  const questions = useQuestions().data
  const decisions = useDecisions().data
  return useMemo(() => {
    if (!spec) return EMPTY
    const resolve = (rid: string): SpecLink | null => {
      const q = questions.find((x) => x.id === rid)
      if (q) return { key: q.key, title: q.title, to: `/sorular/${q.id}` }
      const d = decisions.find((x) => x.id === rid)
      if (d) return { key: d.key, title: d.title, to: `/kararlar/${d.id}` }
      return null
    }
    const pick = (ids: string[]) => ids.map(resolve).filter((l): l is SpecLink => l !== null)
    return { links: { from: pick(spec.links.from), to: pick(spec.links.to) }, issues: linkedIssuesOf(spec, tasks) }
  }, [spec, tasks, questions, decisions])
}

/** http: bağ kimlikleri `GET /refs` ile, bağlı işler tek tek `GET /issues/{id}` ile çözülür; tüm liste çekilmez (spec 0018 REQ-13). */
function useHttpSpecRelated(spec: SpecView | undefined): SpecRelated {
  const ids = useMemo(() => (spec ? [...spec.links.from, ...spec.links.to] : []), [spec])
  const refs = useRefs(ids).data
  const issueIds = useMemo(() => refs.filter((r) => r.kind === 'issue' && spec?.links.to.includes(r.id)).map((r) => r.id).slice(0, MAX_ISSUES), [refs, spec])
  const loaded = useQueries({
    queries: issueIds.map((id) => ({
      queryKey: keys.detail('issues', id),
      queryFn: async () => {
        const r = await repo.issues.get(id)
        return r.ok ? r.data : null
      },
    })),
    combine: (rs) => rs.map((r) => r.data ?? null),
  })
  const issues = useMemo(() => loaded.filter((i): i is Issue => i !== null && !i.archived), [loaded])
  return useMemo(() => {
    if (!spec) return EMPTY
    const byId = new Map(refs.map((r) => [r.id, r]))
    const pick = (list: string[]): SpecLink[] =>
      list.flatMap((id) => {
        const r = byId.get(id)
        if (r?.kind === 'question') return [{ key: r.key, title: r.title, to: `/sorular/${r.id}`, archived: r.archived }]
        if (r?.kind === 'decision') return [{ key: r.key, title: r.title, to: `/kararlar/${r.id}`, archived: r.archived }]
        return []
      })
    return { links: { from: pick(spec.links.from), to: pick(spec.links.to) }, issues }
  }, [spec, refs, issues])
}

export const useSpecRelated: (spec: SpecView | undefined) => SpecRelated = DATA_SOURCE === 'http' ? useHttpSpecRelated : useMockSpecRelated

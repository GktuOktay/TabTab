import { Children, cloneElement, isValidElement, useCallback, useEffect, useState, type ReactElement, type ReactNode } from 'react'
import { glossaryApi, type GlossaryApi, type GlossaryTermT } from './glossaryApi'

// Sözlük terimlerinin belgede vurgulanması (ipucu) ve sözlüğü yükleyen kanca. Vurgu yalnız düz metin düğümlerinde yapılır
// (kod blokları, bağlantılar ve `pre` atlanır); tanım ekranda yalnız metin (`title`) olarak görünür, HTML yorumlanmaz.

const MAX_MARKS = 200
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const lower = (s: string): string => s.toLocaleLowerCase('tr')

export interface Matcher {
  re: RegExp
  byName: Map<string, GlossaryTermT>
}

/** Terim ve takma adlardan tek düzenli ifade (uzun ad önce); sözcük sınırı Unicode harf/rakama göre. */
export function buildMatcher(terms: readonly GlossaryTermT[]): Matcher | null {
  const byName = new Map<string, GlossaryTermT>()
  for (const t of terms) for (const n of [t.term, ...t.aliases]) if (n.trim() && !byName.has(lower(n))) byName.set(lower(n), t)
  if (byName.size === 0) return null
  const names = [...byName.keys()].sort((a, b) => b.length - a.length).map(esc)
  return { re: new RegExp(`(?<![\\p{L}\\p{N}_])(?:${names.join('|')})(?![\\p{L}\\p{N}_])`, 'giu'), byName }
}

export function GlossaryMark({ term, children }: { term: GlossaryTermT; children: ReactNode }) {
  return (
    <abbr className="gl-term" tabIndex={0} title={`${term.term}: ${term.definition}`} data-glossary={term.id}>
      {children}
    </abbr>
  )
}

/** Metin parçasını terimlerle böler. Saf ve sınırlıdır (`MAX_MARKS`). */
export function highlightText(text: string, m: Matcher, budget = { left: MAX_MARKS }): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  for (const hit of text.matchAll(m.re)) {
    if (budget.left <= 0) break
    const term = m.byName.get(lower(hit[0]))
    if (!term) continue
    if (hit.index > last) out.push(text.slice(last, hit.index))
    out.push(
      <GlossaryMark key={`${hit.index}-${term.id}`} term={term}>
        {hit[0]}
      </GlossaryMark>,
    )
    last = hit.index + hit[0].length
    budget.left--
  }
  if (out.length === 0) return [text]
  if (last < text.length) out.push(text.slice(last))
  return out
}

const SKIP = new Set(['a', 'code', 'pre', 'abbr', 'button', 'svg'])
/** Çocuk ağacında düz metinleri vurgular; bağlantı/kod öğelerinin içine inmez. */
export function highlightChildren(children: ReactNode, m: Matcher | null, budget = { left: MAX_MARKS }): ReactNode {
  if (!m) return children
  return Children.map(children, (c) => {
    if (typeof c === 'string') return highlightText(c, m, budget)
    if (isValidElement(c) && typeof c.type === 'string' && !SKIP.has(c.type)) {
      const el = c as ReactElement<{ children?: ReactNode }>
      return el.props.children === undefined ? c : cloneElement(el, undefined, highlightChildren(el.props.children, m, budget))
    }
    return c
  })
}

/** Projenin sözlüğü (yükleme hatası sessizdir: belge yine okunur). `enabled=false`: istek yok. */
export function useGlossaryTerms(projectId: string | undefined, enabled = true, api: GlossaryApi = glossaryApi()): { terms: GlossaryTermT[]; reload: () => void } {
  const [terms, setTerms] = useState<GlossaryTermT[]>([])
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!enabled || !projectId) return undefined
    let live = true
    void api.list({ project: projectId }).then((r) => {
      if (live) setTerms(r.ok ? r.data : [])
    })
    return () => {
      live = false
    }
  }, [api, projectId, enabled, tick])
  const reload = useCallback(() => setTick((t) => t + 1), [])
  return { terms: enabled && projectId ? terms : [], reload }
}

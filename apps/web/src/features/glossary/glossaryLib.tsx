import type { ReactNode } from 'react'
import type { GlossaryTermT } from './glossaryApi'

export function GlossaryMark({ term, children }: { term: GlossaryTermT; children: ReactNode }) {
  return (
    <abbr className="gl-term" tabIndex={0} title={`${term.term}: ${term.definition}`} data-glossary={term.id}>
      {children}
    </abbr>
  )
}

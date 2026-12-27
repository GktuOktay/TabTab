// Oturum anahtarı (spec-0007 §5): CEO cevabı, soruyu soran konuşmayla AYNI Claude oturumunda işlenir. Anahtar = bir iş kaydı
// (`kind:id`). Soru için sıra: üst iş kaydı (issue/spec/diagram) -> soruyu soran çalışmanın anahtarı -> sorunun kendisi.

export type SessionKind = 'issue' | 'question' | 'spec' | 'diagram' | 'approval'
export interface SessionKey {
  kind: SessionKind
  id: string
}

export interface QuestionKeyRow {
  id: string
  parent_kind?: string | null
  parent_id?: string | null
  origin_session_key?: string | null
}

export function questionSessionKey(q: QuestionKeyRow): SessionKey {
  if (q.parent_kind && q.parent_id) return { kind: q.parent_kind as SessionKind, id: q.parent_id }
  if (q.origin_session_key) {
    const i = q.origin_session_key.indexOf(':')
    if (i > 0) return { kind: q.origin_session_key.slice(0, i) as SessionKind, id: q.origin_session_key.slice(i + 1) }
  }
  return { kind: 'question', id: q.id }
}

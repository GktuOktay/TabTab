/** Bağ üçlüleri (K-31, §20.9): yalnız izinli (from, to, kind); diğerleri 422. */
import { deny, ok, type Result } from '../result.js'

export type LinkType = 'question' | 'decision' | 'spec' | 'issue'

export const ALLOWED_LINKS: ReadonlyArray<readonly [LinkType, LinkType, string]> = [
  ['question', 'decision', 'answers'],
  ['decision', 'spec', 'derives'],
  ['spec', 'issue', 'implements'],
  ['decision', 'decision', 'supersedes'],
]

export function checkLink(from: string, to: string, kind: string): Result {
  return ALLOWED_LINKS.some(([f, t, k]) => f === from && t === to && k === kind)
    ? ok()
    : deny('validation_failed', `İzinsiz bağ: ${from} -> ${to} (${kind}).`, { fields: [{ path: 'link', code: 'link_not_allowed' }] })
}

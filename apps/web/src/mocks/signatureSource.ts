import type { SignatureSource } from '@tabtab/domain'
import { messageFor } from '../repo/messages'
import { fail, succeed, type Result, type SignatureSourceView, type SpecGitSignatureView } from '../repo/types'
import { useStore } from './store'

// spec-0046 sahte verisi. Tarayıcıda durum denemek için: `localStorage['mock-source']` = loading | error,
// `localStorage['mock-gitsig']` = loading | error | read_failed | not_connected | not_found | ambiguous | title
// | none | content_matches | content_changed | path_mismatch | unreadable.

const forced = (key: string): string | null => (typeof localStorage === 'undefined' ? null : localStorage.getItem(key))
const never = <T>(): Promise<T> => new Promise<T>(() => undefined)
const refused = (subcode: 'signature_source_pending' | 'git_not_connected') => fail('rule_violation', messageFor(409, { code: 'rule_violation', subcode }), 409)

export function createMockSignatureSource() {
  const sources = new Map<string, SignatureSource>()
  const st = () => useStore.getState()
  const hasRepo = (projectId: string) => st().repositories.some((r) => r.kind === 'project' && r.projectId === projectId)
  const state = (projectId: string): SignatureSourceView => {
    const specs = st().specs.filter((s) => s.projectId === projectId)
    const unsigned = new Set(specs.filter((s) => s.status !== 'signed' && s.status !== 'rejected').map((s) => s.id))
    return {
      source: sources.get(projectId) ?? 'tabtab',
      pendingApprovals: st().approvals.filter((a) => a.projectId === projectId && a.type === 'imza' && a.status === 'pending').length,
      awaitingSpecs: specs.filter((s) => s.status === 'awaiting_signature').length,
      affectedIssues: st().issues.filter((i) => ['todo', 'doing', 'review'].includes(i.status) && !i.archived && i.refs.some((r) => r.kind === 'spec' && unsigned.has(r.id))).length,
    }
  }

  return {
    async signatureSource(projectId: string): Promise<Result<SignatureSourceView>> {
      if (forced('mock-source') === 'loading') return never()
      if (forced('mock-source') === 'error') return fail('internal_error', messageFor(500, null), 500)
      return succeed(state(projectId))
    },
    async setSignatureSource(projectId: string, source: SignatureSource): Promise<Result<SignatureSourceView>> {
      const before = state(projectId)
      if (before.source === source) return succeed(before)
      if (source === 'git' && before.pendingApprovals > 0) return refused('signature_source_pending')
      if (source === 'git' && !hasRepo(projectId)) return refused('git_not_connected')
      sources.set(projectId, source)
      useStore.setState((s) => ({ specs: s.specs.map((x) => (x.projectId === projectId ? { ...x, signatureSource: source } : x)) }))
      // shortcut: sahte veri onay kartı açmaz, yalnız açılacak sayıyı döner; kart ekranı gerekirse mock store'a eklenir.
      return succeed({ ...state(projectId), pendingApprovals: source === 'tabtab' ? before.awaitingSpecs : 0 })
    },
    async gitSignature(specId: string): Promise<Result<SpecGitSignatureView>> {
      const wanted = forced('mock-gitsig')
      if (wanted === 'loading') return never()
      if (wanted === 'error') return fail('internal_error', messageFor(500, null), 500)
      const spec = st().specs.find((s) => s.id === specId)
      const source = sources.get(spec?.projectId ?? '') ?? 'tabtab'
      const none = { source, match: null, path: null, branch: null, commit: null, signature: null }
      if (wanted === 'read_failed' || wanted === 'not_found' || wanted === 'ambiguous' || wanted === 'not_connected') return succeed({ ...none, status: wanted })
      if (!wanted && !hasRepo(spec?.projectId ?? '')) return succeed({ ...none, status: 'not_connected' })
      const signature = wanted === 'content_matches' || wanted === 'content_changed' || wanted === 'path_mismatch' || wanted === 'unreadable' ? wanted : 'none'
      return succeed({ source, status: 'matched', match: wanted === 'title' ? 'title' : 'content', path: `specs/active/${specId}-uzun-bir-spec-dosyasi-adi-ornegi.md`, branch: 'main', commit: '9f2c4a7e1b8d3f6a0c5e2d9b4a7f1c8e3b6d0a5f', signature })
    },
  }
}

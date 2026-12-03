import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import type { GitApi, RepoSpecItemT, RepoSpecListT } from './gitApi'
import { messageFor } from '../../repo/messages'
import { GitTab } from './GitTab'
import { RepoSpecs } from './RepoSpecs'

const ULID = '01J9Z3K8M6Q4W2T7V5X1B0C8DE'
const item = (over: Partial<RepoSpecItemT> = {}): RepoSpecItemT => ({ path: 'specs/active/0016-desk.md', number: 16, title: 'Desk bridge', status: 'active', sizeBytes: 900, tooLarge: false, signature: { state: 'none', sigPath: null }, ...over })
const list = (items: RepoSpecItemT[], over: Partial<RepoSpecListT> = {}): RepoSpecListT => ({ branch: 'main', commit: 'a'.repeat(40), items, truncated: false, skipped: 0, ...over })
const ok = <T,>(data: T) => Promise.resolve({ ok: true as const, data })
const bad = (status: number, code = 'x') => Promise.resolve({ ok: false as const, code, reason: 'teknik ayrıntı', status })
type Api = Required<Pick<GitApi, 'repoSpecs' | 'repoSpecFile'>>
const api = (over: Partial<Api> = {}): Api => ({ repoSpecs: () => ok(list([item()])), repoSpecFile: () => ok({ path: 'specs/active/0016-desk.md', commit: 'a'.repeat(40), content: '# Desk' }), ...over })
const view = (a: Api) => render(<RepoSpecs projectId={ULID} api={a} />)

describe('Depo spec görünümü (AC-30)', () => {
  it('yüklenirken durum gösterir', () => {
    view(api({ repoSpecs: () => new Promise(() => {}) }))
    expect(screen.getByRole('status')).toBeTruthy()
  })

  it('başarı: yol, Status ve imza durumu metin olarak; "signature not verified by TabTab" görünür', async () => {
    view(api({ repoSpecs: () => ok(list([item({ signature: { state: 'content_matches', sigPath: 'approvals/x.sig.json' } }), item({ path: 'specs/active/0017.md', number: 17, signature: { state: 'content_changed', sigPath: 'approvals/y.sig.json' } }), item({ path: 'specs/active/0018.md', signature: { state: 'path_mismatch', sigPath: null } }), item({ path: 'specs/active/0019.md', signature: { state: 'unreadable', sigPath: null } }), item({ path: 'specs/active/0020.md' })])) }))
    const ul = await screen.findByRole('list', { name: 'Depo spec\'leri listesi' })
    expect(within(ul).getByText('specs/active/0016-desk.md')).toBeTruthy()
    expect(within(ul).getAllByText('active').length).toBeGreaterThan(0)
    expect(within(ul).getByText('hash matches (unverified)')).toBeTruthy()
    expect(within(ul).getByText(/imzadan sonra içerik değişti/)).toBeTruthy()
    expect(within(ul).getByText(/imzadaki yol dosya yoluyla uyuşmuyor/)).toBeTruthy()
    expect(within(ul).getByText(/imza okunamadı/)).toBeTruthy()
    expect(screen.getByText(/signature not verified by TabTab/)).toBeTruthy()
    expect(screen.queryByText(/^(approved|verified|onaylandı|doğrulandı)$/i)).toBeNull()
  })

  it('boş liste: boş durum', async () => {
    view(api({ repoSpecs: () => ok(list([])) }))
    expect(await screen.findByText(/spec bulunamadı/i)).toBeTruthy()
  })

  it('truncated/skipped uyarısı gösterilir', async () => {
    view(api({ repoSpecs: () => ok(list([item()], { truncated: true, skipped: 3 })) }))
    expect(await screen.findByText(/kısaltıldı/i)).toBeTruthy()
    expect(screen.getByText(/3 dosya atlandı/)).toBeTruthy()
  })

  it('502 -> depo okunamadı (alert), teknik ayrıntı sızmaz; 409 -> bağlantı/dal mesajı', async () => {
    const { unmount } = view(api({ repoSpecs: () => bad(502, 'upstream_error') }))
    const a = await screen.findByRole('alert')
    expect(a.textContent).toMatch(/depo okunamadı/i)
    expect(a.textContent).not.toMatch(/teknik ayrıntı/)
    unmount()
    view(api({ repoSpecs: () => bad(409, 'rule_violation') }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/bağlantısı yok ya da varsayılan dal bulunamadı/i)
  })

  it('409 alt kodları ayrı metin gösterir; sunucu ayrıntısı sızmaz', async () => {
    const sub = (status: number, code: string, subcode: 'git_not_connected' | 'git_ref_missing' | 'git_read_failed') =>
      Promise.resolve({ ok: false as const, code, reason: messageFor(status, { code: code as 'rule_violation', subcode }), status })
    const texts: string[] = []
    for (const [st, code, sc] of [[409, 'rule_violation', 'git_not_connected'], [409, 'rule_violation', 'git_ref_missing'], [502, 'upstream_error', 'git_read_failed']] as const) {
      const { unmount } = view(api({ repoSpecs: () => sub(st, code, sc) }))
      texts.push((await screen.findByRole('alert')).textContent ?? '')
      unmount()
    }
    expect(new Set(texts).size).toBe(3)
    expect(texts[0]).toMatch(/bağlantı/i)
    expect(texts[1]).toMatch(/dal/i)
    expect(texts[2]).toMatch(/depo okunamadı/i)
  })

  it('yetkisiz/404: görünüm gizlenir', async () => {
    const { container } = view(api({ repoSpecs: () => bad(404, 'not_found') }))
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
    expect(container.textContent).toBe('')
  })

  it('içerik düz metin olarak açılır; XSS fixture etkisiz', async () => {
    const evil = '<script>window.__x=1</script><img src=x onerror="window.__x=1"><a href="javascript:alert(1)">t</a>'
    view(api({
      repoSpecs: () => ok(list([item({ path: 'specs/active/javascript:x.md', title: evil, status: 'onerror=alert(1)' })])),
      repoSpecFile: () => ok({ path: 'specs/active/javascript:x.md', commit: 'a'.repeat(40), content: evil }),
    }))
    fireEvent.click(await screen.findByRole('button', { name: /çeriği göster/i }))
    expect(await screen.findByText(evil, { selector: 'pre' })).toBeTruthy()
    expect(document.querySelector('script')).toBeNull()
    expect(document.querySelector('img')).toBeNull()
    expect(document.querySelector('[onerror]')).toBeNull()
    expect(document.querySelector('a[href^="javascript:"]')).toBeNull()
    expect((window as unknown as { __x?: number }).__x).toBeUndefined()
  })

  it('içerik okunamazsa alert', async () => {
    view(api({ repoSpecFile: () => bad(502, 'upstream_error') }))
    fireEvent.click(await screen.findByRole('button', { name: /çeriği göster/i }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/depo okunamadı/i)
  })

  it('GitTab bağlıyken bölümü gösterir', async () => {
    const conn = { id: ULID, projectId: ULID, repoPath: '/r', defaultBranch: 'main', mode: 'poll' as const, isProduct: false, lastSyncAt: null, lastError: null, commitCount: 0, rowVersion: 1 }
    const g: GitApi = { connection: () => ok(conn), connect: () => bad(500), sync: () => bad(500), commits: () => ok([]), branches: () => ok([]), pulls: () => ok([]), actions: () => ok([]), updateStatus: () => bad(500), ...api() }
    render(<MemoryRouter><GitTab projectId={ULID} api={g} /></MemoryRouter>)
    expect(await screen.findByRole('list', { name: 'Depo spec\'leri listesi' })).toBeTruthy()
  })
})

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { GitApi, GitConnectionT, UpdateStatusT } from './gitApi'
import { GitTab } from './GitTab'
import { UpdateTab } from './UpdateTab'

const ULID = '01J9Z3K8M6Q4W2T7V5X1B0C8DE'
const conn = (over: Partial<GitConnectionT> = {}): GitConnectionT => ({ id: ULID, projectId: ULID, repoPath: '/data/repos/sr', defaultBranch: 'main', mode: 'poll', isProduct: false, lastSyncAt: '2026-11-18T10:00:00.000Z', lastError: null, commitCount: 2, rowVersion: 1, ...over })
const ok = <T,>(data: T) => Promise.resolve({ ok: true as const, data })

function fakeApi(over: Partial<GitApi> = {}): GitApi {
  return {
    connection: () => ok(conn()),
    connect: () => ok(conn({ mode: 'webhook', webhookSecret: 'ab'.repeat(32) })),
    sync: () => ok({ commits: 2, newCommits: 0, linked: 0, branches: 1 }),
    commits: () => ok([{ id: ULID, sha: 'abcdef1234567', author: 'Dev', authoredAt: '2026-11-18T09:00:00.000Z', subject: '[SR-1] login ekranı', branch: 'main', issues: ['SR-1'] }]),
    branches: () => ok([{ name: 'main', headSha: 'abcdef1234567', updatedAt: '2026-11-18T09:00:00.000Z' }]),
    pulls: () => ok([{ number: 7, title: 'Giriş', state: 'merged' as const, headBranch: 'feat/x', baseBranch: 'main', author: 'dev', url: null, updatedAt: '2026-11-18T09:00:00.000Z', issues: [] }]),
    actions: () => ok([{ id: ULID, projectId: ULID, kind: 'push' as const, params: { branch: 'main' }, approvalId: ULID, approvalKey: 'SR-ONY1', status: 'requested' as const, result: null, requestedBy: 'devops', createdAt: '2026-11-18T09:30:00.000Z', finishedAt: null }]),
    updateStatus: () => Promise.reject(new Error('kullanılmadı')),
    ...over,
  }
}
const renderTab = (api: GitApi) => render(<MemoryRouter><GitTab projectId={ULID} api={api} /></MemoryRouter>)

describe('Proje > Git sekmesi (B4)', () => {
  it('bağlantı, commit (iş anahtarı bağlantısıyla), dal, PR ve bekleyen git eylemi görünür; yürütme düğmesi yok', async () => {
    renderTab(fakeApi())
    const commits = await screen.findByRole('list', { name: 'Commit\'ler' })
    expect(within(commits).getByText('abcdef1')).toBeTruthy()
    expect(within(commits).getByRole('link', { name: 'SR-1' }).getAttribute('href')).toBe('/isler/sr-1')
    expect(screen.getByText('/data/repos/sr')).toBeTruthy()
    expect(within(screen.getByRole('list', { name: 'Dallar' })).getByText('main')).toBeTruthy()
    expect(within(screen.getByRole('list', { name: 'Pull request\'ler' })).getByText('Birleşti')).toBeTruthy()
    const actions = screen.getByRole('list', { name: 'Git eylemleri' })
    expect(within(actions).getByText('Onay bekliyor')).toBeTruthy()
    expect(within(actions).getByText(/SR-ONY1/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /push|deploy|merge|çalıştır|onayla/i })).toBeNull() // onay yalnız Onaylar ekranında (passkey)
    expect(screen.getByRole('link', { name: 'Onaylar' }).getAttribute('href')).toBe('/onaylar')
  })

  it('başarısız git eyleminde ham kod (project_archived) değil messages.ts metni gösterilir', async () => {
    const failed = { id: ULID, projectId: ULID, kind: 'push' as const, params: { branch: 'main' }, approvalId: ULID, approvalKey: 'SR-ONY1', status: 'failed' as const, result: 'project_archived', requestedBy: 'devops', createdAt: '2026-11-18T09:30:00.000Z', finishedAt: '2026-11-18T09:31:00.000Z' }
    renderTab(fakeApi({ actions: () => ok([failed]) }))
    const actions = await screen.findByRole('list', { name: 'Git eylemleri' })
    expect(within(actions).getByText(/Proje arşivde; değişiklik yapılamaz/)).toBeTruthy()
    expect(within(actions).queryByText(/project_archived/)).toBeNull()
  })

  it('bağlantı yoksa bağlama formu: webhook anahtarı yalnız bir kez gösterilir', async () => {
    let connected = false
    const connect = vi.fn(() => {
      connected = true
      return ok(conn({ mode: 'webhook', webhookSecret: 'ab'.repeat(32) }))
    })
    renderTab(fakeApi({ connection: () => ok(connected ? conn({ mode: 'webhook' }) : null), connect }))
    const path = await screen.findByLabelText('Yerel klon yolu')
    expect((screen.getByRole('button', { name: 'Bağla' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(path, { target: { value: '/data/repos/sr' } })
    fireEvent.change(screen.getByLabelText('Eşitleme'), { target: { value: 'webhook' } })
    fireEvent.click(screen.getByRole('button', { name: 'Bağla' }))
    await waitFor(() => expect(connect).toHaveBeenCalledWith(ULID, { repoPath: '/data/repos/sr', mode: 'webhook', isProduct: false }))
    expect(await screen.findByText('ab'.repeat(32))).toBeTruthy()
    expect(screen.getByText(/yalnız bir kez gösterilir/)).toBeTruthy()
  })

  it('sunucu hatası alert olarak gösterilir; "Şimdi eşitle" API\'yi çağırır', async () => {
    const sync = vi.fn(() => ok({ commits: 2, newCommits: 1, linked: 1, branches: 1 }))
    renderTab(fakeApi({ sync }))
    fireEvent.click(await screen.findByRole('button', { name: 'Şimdi eşitle' }))
    await waitFor(() => expect(sync).toHaveBeenCalledWith(ULID))
  })

  it('yükleme hatası: alert', async () => {
    renderTab(fakeApi({ connection: () => Promise.resolve({ ok: false as const, code: 'x', reason: 'Sunucuya ulaşılamadı.', status: 500 }) }))
    expect((await screen.findByRole('alert')).textContent).toContain('Sunucuya ulaşılamadı.')
  })
})

const renderUpdate = (el: React.ReactElement) => render(<MemoryRouter>{el}</MemoryRouter>)

const status = (over: Partial<UpdateStatusT> = {}): UpdateStatusT => ({
  current: { version: '2.0.0', commit: 'abc1234', migration: '0300_git_updates' },
  maintenance: false,
  policy: { issuer: 'https://token.actions.githubusercontent.com', workflow: '.github/workflows/release.yml', tagPattern: 'refs/tags/v[0-9]+' },
  lastRun: null,
  runs: [
    { id: ULID, startedAt: '2026-11-18T10:00:00.000Z', finishedAt: '2026-11-18T10:02:00.000Z', fromVersion: '1.0.0', toVersion: '2.0.0', imageDigest: `sha256:${'2'.repeat(64)}`, status: 'rolled_back', reason: 'migration başarısız', steps: [{ name: 'verify', ok: true }, { name: 'migrate', ok: false }] },
    { id: '01J9Z3K8M6Q4W2T7V5X1B0C8DF', startedAt: '2026-11-17T10:00:00.000Z', finishedAt: '2026-11-17T10:02:00.000Z', fromVersion: '0.9.0', toVersion: '1.0.0', imageDigest: `sha256:${'1'.repeat(64)}`, status: 'refused', reason: 'imza doğrulanamadı', steps: [{ name: 'verify', ok: false }] },
  ],
  ...over,
})

describe('Ayarlar > Güncelleme sekmesi (B4)', () => {
  it('sürüm, şema, sabit politika ve son çalışmalar (geri alındı / reddedildi) görünür', async () => {
    renderUpdate(<UpdateTab api={fakeApi({ updateStatus: () => ok(status({ maintenance: true })) })} />)
    expect(await screen.findByText('2.0.0')).toBeTruthy()
    expect(screen.getByText('0300_git_updates')).toBeTruthy()
    expect(screen.getByText('Bakım kipi: yazma durdu')).toBeTruthy()
    expect(within(screen.getByRole('list', { name: 'Politika' })).getByText('.github/workflows/release.yml')).toBeTruthy()
    const runs = screen.getByRole('list', { name: 'Güncelleme çalışmaları' })
    expect(within(runs).getByText('Geri alındı')).toBeTruthy()
    expect(within(runs).getByText('Reddedildi (imza)')).toBeTruthy()
    expect(within(runs).getByText(/migrate ✗/)).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull() // güncelleme arayüzden başlatılmaz: host komutu
  })

  it('iki kurulumun güncelleme yolu: kökte imza doğrulaması yok, ./stack politikası ve kayıt notu (spec-0026 CB-3)', async () => {
    const { container } = renderUpdate(<UpdateTab api={fakeApi({ updateStatus: () => ok(status({ runs: [] })) })} />)
    await screen.findByText('2.0.0')
    const paragraphs = [...container.querySelectorAll('p')].map((p) => p.textContent)
    expect(paragraphs).toContain('Kök klasörde docker compose ile kurduysanız: önce yedek alın ve çalışan imajı saklayın (adımlar: Kurulum > Güncelleme), sonra TabTab klasöründe git pull ve docker compose up -d --build --remove-orphans çalıştırın. Bu yolda imza doğrulaması yoktur: indirdiğiniz kod olduğu gibi derlenir.')
    expect(paragraphs).toContain('./stack ile kurduysanız: ./stack tabtab update --image …@sha256:… --version x.y.z. Bu komut host\'ta, sizin kullanıcınızla yürür; imzayı doğrulamadan hiçbir şey kurmaz.')
    expect(paragraphs).toContain('Yalnız ./stack ile yapılan güncellemede geçerlidir: yalnız şu kimlikten imzalı imaj kurulur; ayardan, ortamdan ya da bayraktan gevşetilemez.')
    expect(paragraphs).toContain('Yalnız ./stack tabtab update çalışmaları burada görünür; kök kurulumdaki güncellemeler kaydedilmez.')
    expect(screen.getByRole('link', { name: 'Kurulum > Güncelleme' }).getAttribute('href')).toBe('/yardim/kurulum#guncelleme')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('çalışma yoksa boş durum; hata alert', async () => {
    const { unmount } = renderUpdate(<UpdateTab api={fakeApi({ updateStatus: () => ok(status({ runs: [] })) })} />)
    expect(await screen.findByText('Henüz güncelleme çalıştırılmadı.')).toBeTruthy()
    unmount()
    renderUpdate(<UpdateTab api={fakeApi({ updateStatus: () => Promise.resolve({ ok: false as const, code: 'forbidden', reason: 'Yetkisiz.', status: 403 }) })} />)
    expect((await screen.findByRole('alert')).textContent).toContain('Yetkisiz.')
  })
})

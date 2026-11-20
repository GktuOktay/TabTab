import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ExportPanel } from './ExportPanel'
import { ImportPanel } from './ImportPanel'
import type { Analysis, Job, TransferApi } from './transferApi'

const ok = <T,>(data: T) => Promise.resolve({ ok: true as const, data })
const NOW = '2026-11-20T10:00:00.000Z'
const job = (over: Partial<Job>): Job => ({ id: '01J9Z3K8M6Q4W2T7V5X1B0C8DE', kind: 'export', state: 'running', progress: { phase: 'collect', done: 1, total: 4, message: 'Okunuyor' }, createdAt: NOW, expiresAt: NOW, ...over })

function api(over: Partial<TransferApi> = {}): TransferApi {
  return {
    startExport: () => ok(job({})),
    upload: () => Promise.reject(new Error('yok')),
    apply: () => Promise.reject(new Error('yok')),
    discard: () => ok(null),
    watch: () => () => undefined,
    downloadUrl: (p) => p,
    ...over,
  }
}

describe('Ayarlar > Taşıma: dışa aktarma', () => {
  it('parola zorunlu (8+, tekrar eşleşmeli); şifresiz bilerek seçilir; iş bitince indirme bağlantısı çıkar', async () => {
    const startExport = vi.fn(() => ok(job({})))
    let push: ((j: Job) => void) | null = null
    const a = api({ startExport, watch: (_k, _id, on) => ((push = on), () => undefined) })
    render(<ExportPanel projects={[{ id: 'p1', code: 'SR', title: 'Sahra' }]} api={a} />)
    fireEvent.click(screen.getByRole('button', { name: 'Dışa aktar' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/En az bir proje/)
    fireEvent.click(screen.getByLabelText(/SR · Sahra/))
    fireEvent.click(screen.getByRole('button', { name: 'Dışa aktar' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/en az 8/)
    fireEvent.change(screen.getByLabelText(/^Paket parolası/), { target: { value: 'uzun-parola-1' } })
    fireEvent.change(screen.getByLabelText('Parola (tekrar)'), { target: { value: 'baska-parola-1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Dışa aktar' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/aynı değil/)
    expect(startExport).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Parola (tekrar)'), { target: { value: 'uzun-parola-1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Dışa aktar' }))
    await waitFor(() => expect(startExport).toHaveBeenCalledWith({ projects: ['p1'], passphrase: 'uzun-parola-1' }))
    await waitFor(() => expect(push).not.toBeNull())
    push!(job({ state: 'done', result: { fileName: 'tabtab-SR-20261120.tabtab', bytes: 2048, encrypted: true, downloadPath: '/api/v1/exports/x/download?t=abc', projects: [{ code: 'SR', title: 'Sahra' }], counts: { issue: 3 }, files: { count: 1, bytes: 10, missing: 0 } } }))
    const link = await screen.findByRole('link', { name: /İndir/ })
    expect(link.getAttribute('href')).toBe('/api/v1/exports/x/download?t=abc')
    expect(screen.getByText('Şifreli')).toBeTruthy()
  })

  it('şifresiz seçilince parola alanları gizlenir ve istek unencrypted taşır', async () => {
    const startExport = vi.fn(() => ok(job({})))
    render(<ExportPanel projects={[{ id: 'p1', code: 'SR', title: 'Sahra' }]} preselect={['p1']} api={api({ startExport })} />)
    fireEvent.click(screen.getByLabelText(/Şifresiz dışa aktar/))
    expect(screen.queryByLabelText(/^Paket parolası/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Dışa aktar' }))
    await waitFor(() => expect(startExport).toHaveBeenCalledWith({ projects: ['p1'], unencrypted: true }))
  })
})

const analysis = (over: Partial<Analysis['groups'][number]> = {}, same = false): Analysis => ({
  manifest: { appVersion: '1.0.0', createdAt: NOW, sourceInstanceId: 'X', scope: 'projects', schemaLevel: 3100, schemaTag: '3100_transfer_bundle', formatVersion: 1, fileCount: 1, fileBytes: 10, missingFiles: 0, auditEvents: 2 },
  manifestHash: 'h'.repeat(64),
  schema: { bundle: 3100, local: 3100, status: 'same' },
  sameInstance: same,
  warnings: [],
  groups: [{ id: 'p1', code: 'SR', title: 'Sahra', counts: { issue: 3, comment: 2 }, total: 9, conflicts: [{ kind: 'project_exists', message: 'Aynı kimlikli proje var' }], options: ['merge', 'new', 'skip'], defaultAction: 'merge', suggestedCode: 'SRA', localProject: { id: 'p1', code: 'SR', title: 'Sahra' }, ...over }],
})

describe('Ayarlar > Taşıma: içe aktarma', () => {
  it('çözümleme tablosu, başka kurulumdan birleştirme için onay şartı, yeni kod seçimi ve sonuç', async () => {
    const upload = vi.fn(() => ok({ id: 'imp1', expiresAt: NOW, analysis: analysis() }))
    const apply = vi.fn(() => ok(job({ kind: 'import' })))
    let push: ((j: Job) => void) | null = null
    render(<ImportPanel api={api({ upload, apply, watch: (_k, _id, on) => ((push = on), () => undefined) })} />)
    const file = new File(['x'], 'p.tabtab', { type: 'application/octet-stream' })
    fireEvent.change(screen.getByLabelText('Taşıma paketi (.tabtab)'), { target: { files: [file] } })
    fireEvent.click(screen.getByRole('button', { name: 'Yükle ve çözümle' }))
    const table = await screen.findByRole('table', { name: 'Çözümleme raporu' })
    expect(within(table).getByText('Aynı kimlikli proje var')).toBeTruthy()
    // birleştirme + başka kurulum: onay kutusu şart
    const apply1 = screen.getByRole('button', { name: 'İçe aktar' })
    expect((apply1 as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByLabelText(/birleştirmeyi onaylıyorum/))
    expect((apply1 as HTMLButtonElement).disabled).toBe(false)
    // yeni proje: kod alanı çıkar
    fireEvent.change(screen.getByLabelText('SR için eylem'), { target: { value: 'new' } })
    expect((screen.getByLabelText('Yeni kod') as HTMLInputElement).value).toBe('SRA')
    fireEvent.click(screen.getByRole('button', { name: 'İçe aktar' }))
    await waitFor(() => expect(apply).toHaveBeenCalledWith('imp1', { mappings: [{ projectId: 'p1', action: 'new', newCode: 'SRA' }], dryRun: false, confirmMerge: false }))
    await waitFor(() => expect(push).not.toBeNull())
    push!(job({ kind: 'import', state: 'done', result: { dryRun: false, groups: [{ id: 'p1', code: 'SR', action: 'new', projectId: 'n1', resultCode: 'SRA', inserted: { issue: 3 }, updated: {}, keptLocal: 0, same: 0, conflicts: [], files: { written: 1, reused: 0, missing: 0 }, status: 'applied' }] } }))
    expect(await screen.findByText(/3 eklendi/)).toBeTruthy()
    expect(screen.getByText('Uygulandı')).toBeTruthy()
  })

  it('hata: parola gerekli ise mesaj gösterilir', async () => {
    const upload = vi.fn(() => Promise.resolve({ ok: false as const, code: 'validation_failed', reason: 'Paket parolayla şifreli; parola gerekli.', status: 422 }))
    render(<ImportPanel api={api({ upload })} />)
    fireEvent.change(screen.getByLabelText('Taşıma paketi (.tabtab)'), { target: { files: [new File(['x'], 'p.tabtab')] } })
    fireEvent.click(screen.getByRole('button', { name: 'Yükle ve çözümle' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/parola gerekli/)
  })
})

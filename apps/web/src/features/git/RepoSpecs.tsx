import { useEffect, useState } from 'react'
import { Card, Lozenge, LoadingState, type LozengeTone } from '../../ui'
import { GIT_SUBCODE_TEXT } from '../../repo/messages'
import type { RepoSpecItemT, RepoSpecListT, RepoSpecsApi } from './gitApi'

// DRAFT (ux-writer): tüm Türkçe metinler taslaktır; İngilizce iki ifade spec AC-30'dan birebirdir.
const SIG: Record<RepoSpecItemT['signature']['state'], { label: string; tone: LozengeTone; icon: string }> = {
  none: { label: 'imza kaydı yok', tone: 'def', icon: '○' },
  content_matches: { label: 'hash matches (unverified)', tone: 'prog', icon: '◐' },
  content_changed: { label: 'içerik değişti (content_changed)', tone: 'warn', icon: '△' },
  path_mismatch: { label: 'yol uyuşmuyor (path_mismatch)', tone: 'warn', icon: '△' },
  unreadable: { label: 'okunamadı (unreadable)', tone: 'err', icon: '✕' },
}
const NOTE = 'signature not verified by TabTab' // spec AC-30, birebir
const ERR_READ = 'Klon okunamadı. Depo yolunu ve sunucu erişimini kontrol edin.' // DRAFT
const ERR_CONN = 'Git bağlı değil ya da varsayılan dal yok.' // DRAFT
const ERR_OTHER = 'Spec listesi şu an alınamadı.' // DRAFT

type Fail = { status: number; reason?: string }
const KNOWN = new Set(Object.values(GIT_SUBCODE_TEXT))
/** Teknik ayrıntı kullanıcıya gösterilmez; yalnız bilinen git alt kodu metni ya da durum koduna göre sabit metin. */
const errText = (r: Fail): string => (r.reason && KNOWN.has(r.reason) ? r.reason : r.status === 502 ? ERR_READ : r.status === 409 ? ERR_CONN : ERR_OTHER)
const hidden = (r: Fail): boolean => r.status === 404 || r.status === 401 || r.status === 403

type View = { s: 'loading' } | { s: 'hidden' } | { s: 'error'; msg: string } | { s: 'ok'; data: RepoSpecListT }

/** Depo spec'leri (D-2): salt okunur; imza alanı yalnız kayıt etiketidir, TabTab doğrulamaz. İçerik düz metin (<pre>). */
export function RepoSpecs({ projectId, api }: { projectId: string; api: RepoSpecsApi }) {
  const [view, setView] = useState<View>({ s: 'loading' })
  const [open, setOpen] = useState<{ path: string; content?: string; error?: string } | null>(null)

  useEffect(() => {
    let live = true
    void api.repoSpecs(projectId).then((r) => {
      if (!live) return
      if (r.ok) return setView({ s: 'ok', data: r.data })
      setView(hidden(r) ? { s: 'hidden' } : { s: 'error', msg: errText(r) })
    })
    return () => {
      live = false
    }
  }, [api, projectId])

  const show = async (path: string) => {
    setOpen({ path })
    const r = await api.repoSpecFile(projectId, path)
    setOpen(r.ok ? { path, content: r.data.content } : { path, error: errText(r) })
  }

  if (view.s === 'hidden') return null
  return (
    <Card aria-labelledby="git-specs">
      <h2 id="git-specs" className="dash-card-h u-font-size-14">Depo spec'leri</h2>
      {view.s === 'loading' && <LoadingState />}
      {view.s === 'error' && <p className="qa-error" role="alert">{view.msg}</p>}
      {view.s === 'ok' && (
        <>
          <p className="subtle small">{NOTE} · {view.data.branch} @ {view.data.commit.slice(0, 7)}</p>
          {(view.data.truncated || view.data.skipped > 0) && (
            <p className="subtle small">{view.data.truncated ? 'Liste kısaltıldı. ' : ''}{view.data.skipped > 0 ? `${view.data.skipped} dosya atlandı.` : ''}</p>
          )}
          {view.data.items.length === 0 ? (
            <p className="subtle">Depoda spec bulunamadı.</p>
          ) : (
            <ul className="dash-list" aria-label="Depo spec'leri">
              {view.data.items.map((it) => {
                const sig = SIG[it.signature.state]
                return (
                  <li key={it.path}>
                    <div className="t">
                      <code>{it.path}</code> {it.title}
                      <div className="m">{it.status ?? '-'}{it.tooLarge ? ' · çok büyük' : ''}</div>
                    </div>
                    <span className="u-display-flex_gap-8">
                      <Lozenge tone={sig.tone}><span aria-hidden="true">{sig.icon} </span>{sig.label}</Lozenge>
                      {!it.tooLarge && <button type="button" className="btn sm" onClick={() => void show(it.path)}>İçeriği göster</button>}
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
          {open?.error && <p className="qa-error" role="alert">{open.error}</p>}
          {open?.content !== undefined && <pre aria-label={`İçerik: ${open.path}`} className="small">{open.content}</pre>}
        </>
      )}
    </Card>
  )
}

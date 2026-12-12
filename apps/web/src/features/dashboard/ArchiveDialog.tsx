import { useEffect, useId, useState } from 'react'
import { Archive } from 'lucide-react'
import { Button, Modal, pushFlag } from '../../ui'
import { useActions } from '../../data'
import { repo, type ArchivePreview, type Project } from '../../repo'
import { t, tf } from './copy'

type Counts = { status: 'loading' } | { status: 'error' } | { status: 'ready'; data: ArchivePreview }

/**
 * Arşivle penceresi (spec-0018 §4, tasarım notu). Sayılar yüklenmeden gönder kapalıdır; sayı hatasında yeniden deneme sunulur
 * (mevcut genel "Yeniden dene" etiketi). Sayılar yalnız bilgidir: sunucu arşivleme işleminde yeniden hesaplar.
 */
export function ArchiveDialog({ project, open, onClose }: { project: Project; open: boolean; onClose: () => void }) {
  const { archiveProject } = useActions()
  const [result, setResult] = useState<{ key: string; counts: Counts }>({ key: '', counts: { status: 'loading' } })
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const cancelId = useId()
  // Sonuç, istendiği denemenin anahtarıyla saklanır: anahtar bu denemeyle eşleşmiyorsa "yükleniyor" sayılır (efekt içinde eşzamanlı setState yok).
  // Eski denemenin geç yanıtı yeni denemenin sonucunun üstüne yazamaz (anahtar farklı + `live` bayrağı).
  const key = `${project.id}:${attempt}`
  const counts: Counts = result.key === key ? result.counts : { status: 'loading' }

  useEffect(() => {
    if (!open) return
    let live = true
    const settle = (c: Counts) => {
      if (live) setResult({ key, counts: c })
    }
    void repo.projects.archivePreview(project.id).then(
      (r) => settle(r.ok ? { status: 'ready', data: r.data } : { status: 'error' }),
      () => settle({ status: 'error' }),
    )
    return () => {
      live = false
    }
  }, [open, project.id, key])

  const submit = async () => {
    setBusy(true)
    setFailed(false)
    const r = await archiveProject(project.id)
    setBusy(false)
    if (r.ok) {
      pushFlag({ channel: 'basari', title: tf('archive.done', { code: project.key }) })
      onClose()
    } else setFailed(true)
  }

  const c = counts.status === 'ready' ? counts.data : null
  const none = c !== null && c.openQuestions + c.pendingApprovals + c.pendingSignatures + c.activeClaims === 0
  return (
    <Modal
      open={open}
      onClose={busy ? () => undefined : onClose}
      title={t('archive.confirm.title')}
      size="sm"
      icon={Archive}
      initialFocus={() => document.getElementById(cancelId)}
      footer={
        <>
          <Button id={cancelId} variant="subtle" size="lg" disabled={busy} onClick={onClose}>
            {t('archive.confirm.cancel')}
          </Button>
          <Button variant="primary" size="lg" loading={busy} disabled={counts.status !== 'ready'} onClick={() => void submit()}>
            {t('archive.confirm.submit')}
          </Button>
        </>
      }
    >
      <div aria-busy={counts.status === 'loading' || undefined}>
        <p>{tf('archive.confirm.body', { code: project.key })}</p>
        {counts.status === 'loading' && <p className="subtle">{t('archive.preview.loading')}</p>}
        {counts.status === 'error' && (
          <p role="alert">
            {t('archive.preview.error')}{' '}
            <Button size="sm" variant="subtle" onClick={() => setAttempt((n) => n + 1)}>
              Yeniden dene
            </Button>
          </p>
        )}
        {c && !none && (
          <>
            <p className="subtle">{tf('archive.confirm.counts', { questions: c.openQuestions, approvals: c.pendingApprovals + c.pendingSignatures, claims: c.activeClaims })}</p>
            <p className="subtle">{t('archive.confirm.countsNote')}</p>
          </>
        )}
        {none && <p className="subtle">{t('archive.confirm.none')}</p>}
        {failed && <p role="alert">{t('archive.error.failed')}</p>}
      </div>
    </Modal>
  )
}

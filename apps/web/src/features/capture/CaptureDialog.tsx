import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Button, Modal, Select, Textarea } from '../../ui'
import { pushFlag } from '../../ui/flags'
import { useActiveProject, useAllProjects, useIssue } from '../../data'
import { TabTabMark } from '../../app/TabTabMark'
// `captureApi` api-contract (zod) ister: ana pakete girmez, çağrı anında yüklenir (CSP/Trusted Types, bkz. zodConfig.ts).
import type { CaptureInput, CaptureKindT } from './captureApi'
import { recordOfPath, readSelectedText, forgetSelectedText } from './pageContext'

const KINDS: Array<{ value: CaptureKindT; label: string }> = [
  { value: 'issue', label: 'İş (ajan alır)' },
  { value: 'expectation', label: 'Beklenen' },
  { value: 'note', label: 'Not' },
]
const DONE: Record<CaptureKindT, string> = { issue: 'İş açıldı', expectation: 'Beklenen eklendi', note: 'Not eklendi' }

/** Hızlı yakalama (Tab Tab, sunucu modu): metin + açık sayfanın bağlamı (rota, açık kayıt, seçili metin) ajan için kayda dönüşür. */
export function CaptureDialog({ initialText, onClose }: { initialText: string; onClose: () => void }) {
  const loc = useLocation()
  const navigate = useNavigate()
  const projects = useAllProjects().data
  const active = useActiveProject()
  const rec = recordOfPath(loc.pathname)
  const issue = useIssue(rec?.recordType === 'issue' ? rec.recordRef : undefined).data
  // Bağlam diyalog açılırken alınır (palette odak değiştirir, seçim sonradan kaybolur).
  const [selected] = useState(readSelectedText)
  useEffect(() => { forgetSelectedText() }, [])
  const [route] = useState(loc.pathname)
  const [text, setText] = useState(initialText)
  const [kind, setKind] = useState<CaptureKindT>('issue')
  const [pickedProject, setPickedProject] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const projectId = pickedProject || issue?.projectId || active?.id || projects[0]?.id || ''

  const submit = async () => {
    if (!text.trim()) return setError('Ne istediğinizi kısaca yazın.')
    if (!projectId) return setError('Bir proje seçin.')
    setBusy(true)
    const context: CaptureInput['context'] = { route, ...(rec ? { recordType: rec.recordType, recordRef: rec.recordRef } : {}), ...(selected ? { selectedText: selected } : {}) }
    const { captureApi } = await import('./captureApi')
    const r = await captureApi().create({ projectId, kind, text: text.trim(), context })
    setBusy(false)
    if (!r.ok) return setError(r.reason)
    const key = r.data.record.key
    pushFlag({
      channel: 'basari',
      title: `${DONE[kind]}: ${key}`,
      ...(r.data.linkedKey ? { description: `${r.data.linkedKey} kaydına bağlandı.` } : {}),
      actions: [{ label: 'Aç', onClick: () => navigate(kind === 'expectation' ? '/?k=beklenen' : kind === 'issue' ? `/isler/${r.data.record.id}` : r.data.record.type === 'document' ? `/belgeler/${r.data.record.id}` : `/isler/${r.data.linkedKey ?? ''}`) }],
    })
    onClose()
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title="Hızlı yakalama"
      closeButton
      footer={
        <>
          <span className="subtle small u-margin-right-auto">
            <kbd>⌘</kbd>
            <kbd>↵</kbd> gönder
          </span>
          <Button variant="subtle" onClick={onClose}>
            Vazgeç
          </Button>
          <Button variant="primary" onClick={() => void submit()} disabled={busy}>
            <TabTabMark size={16} />
            Tab Tab
          </Button>
        </>
      }
    >
      <div
        className="u-display-grid_gap-16"
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') void submit()
        }}
      >
        <p className="subtle u-margin-0">Kısaca yazın; açık sayfa bilgisi kayda eklenir ve ajan bağlamı görür.</p>
        <Textarea label="Ne istiyorsunuz?" required placeholder="ör. Şifre alanına göster/gizle düğmesi ekle" value={text} onChange={(e) => { setText(e.target.value); setError('') }} error={error} />
        <div className="grid u-grid-template-columns-1fr-1fr">
          <Select label="Tür" value={kind} onChange={(e) => setKind(e.target.value as CaptureKindT)} options={KINDS} />
          <Select label="Proje" value={projectId} onChange={(e) => setPickedProject(e.target.value)} options={projects.map((p) => ({ value: p.id, label: p.title }))} />
        </div>
        <p className="subtle small u-margin-0" data-testid="capture-context">
          Bağlam: <code>{route}</code>
          {rec ? <> · {issue?.key ?? rec.recordRef}</> : null}
          {selected ? <> · seçili metin ({selected.length} karakter)</> : null}
        </p>
      </div>
    </Modal>
  )
}

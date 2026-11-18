import { useState } from 'react'
import { Button, Modal, Select, Textarea } from '../ui'
import { DATA_SOURCE } from '../repo'
import { CaptureDialog } from '../features/capture/CaptureDialog'
import { useSelectionTracking } from '../features/capture/pageContext'
import { useActiveProject, useAllProjects, useQuickRequest } from '../data'
import { useOverlays } from './overlays'
import { TabTabMark } from './TabTabMark'

type Lane = 'auto' | '1' | '2' | '3'

/** Hızlı istek (Tab Tab): kısa isteği yazın, ajanlar soruları sorar, isteri ve spec'i açar. */
export function QuickRequestModal() {
  const quickOpen = useOverlays((s) => s.quickOpen)
  const quickText = useOverlays((s) => s.quickText)
  const closeQuick = useOverlays((s) => s.closeQuick)
  // Sunucu modunda (WP-10) yakalama gerçektir: metin + sayfa bağlamı ajan için kayda dönüşür. Mock modunda eski sohbet kaydı akışı sürer.
  const http = DATA_SOURCE === 'http'
  useSelectionTracking()
  if (!quickOpen) return null
  return http ? <CaptureDialog initialText={quickText} onClose={closeQuick} /> : <QuickRequestDialog />
}

function QuickRequestDialog() {
  const { quickText, closeQuick } = useOverlays()
  const projects = useAllProjects().data
  const activeId = useActiveProject()?.id ?? ''
  const create = useQuickRequest()
  const [text, setText] = useState(quickText)
  const [projectId, setProjectId] = useState(activeId)
  const [lane, setLane] = useState<Lane>('auto')
  const [error, setError] = useState('')

  const submit = () => {
    if (!text.trim()) {
      setError('Ne istediğinizi kısaca yazın.')
      return
    }
    create?.({ text, projectId: projectId || activeId, lane })
    closeQuick()
  }

  return (
    <Modal
      open
      onClose={closeQuick}
      size="md"
      title="Hızlı istek"
      closeButton
      footer={
        <>
          <span className="subtle small u-margin-right-auto">
            <kbd>⌘</kbd>
            <kbd>↵</kbd> gönder
          </span>
          <Button variant="subtle" onClick={closeQuick}>
            Vazgeç
          </Button>
          <Button variant="primary" onClick={submit} disabled={!create}>
            <TabTabMark size={16} />
            Tab Tab
          </Button>
        </>
      }
    >
      <div
        className="u-display-grid_gap-16"
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') submit()
        }}
      >
        <p className="subtle u-margin-0">
          Kısaca yazın. Ajanlar soruları sorar, isteri ve spec'i açar.
        </p>
        <Textarea label="Ne istiyorsunuz?" required placeholder="ör. Müşteri portalına e-posta ile giriş" value={text} onChange={(e) => { setText(e.target.value); setError('') }} error={error} />
        <div className="grid u-grid-template-columns-1fr-1fr">
          <Select label="Proje" value={projectId} onChange={(e) => setProjectId(e.target.value)} options={projects.map((p) => ({ value: p.id, label: p.title }))} />
          <Select
            label="Lane"
            value={lane}
            onChange={(e) => setLane(e.target.value as Lane)}
            options={[
              { value: 'auto', label: 'Otomatik' },
              { value: '1', label: '1 · küçük' },
              { value: '2', label: '2 · orta' },
              { value: '3', label: '3 · büyük' },
            ]}
          />
        </div>
      </div>
    </Modal>
  )
}

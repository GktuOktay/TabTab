import { useEffect, useMemo, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import type { Spec } from '@tabtab/domain'
import { relativeTime } from '../../mocks/format'
import { pushFlag } from '../../ui/flags'
import { Button, Modal, Textarea } from '../../ui'
import { baseExtensions, ParaMarks, paraKey, type ParaMeta } from './extensions'
import { changedBlocks, useSpecsLocal } from './mocks'
import { mdToHtml, parseBlocks } from './md'
import './specs.css'

const NONE: never[] = []

class MetaHolder {
  meta: ParaMeta | null = null
  set(m: ParaMeta | null) {
    this.meta = m
  }
}

/** Spec metni: TipTap salt okunur görünüm + paragraf yorumu + imzadan sonra değişen paragraf işareti. */
/** `readOnly` (arşivli proje): yeni yorum düğmesi çizilmez, yorum penceresinde ekleme yok; mevcut yorumlar okunur. */
export function SpecBody({ spec, showMeta, readOnly = false }: { spec: Spec; showMeta: boolean; readOnly?: boolean }) {
  const comments = useSpecsLocal((s) => s.paraComments[spec.id])
  const snapshot = spec.signature?.body
  const addParaComment = useSpecsLocal((s) => s.addParaComment)
  const [open, setOpen] = useState<number | null>(null)
  const [text, setText] = useState('')
  const [holder] = useState(() => new MetaHolder())

  const changed = useMemo(() => changedBlocks(snapshot, spec.body), [snapshot, spec.body])
  const blocks = useMemo(() => parseBlocks(spec.body), [spec.body])

  const editor = useEditor(
    {
      extensions: baseExtensions([ParaMarks.configure({ getMeta: () => holder.meta })]),
      content: mdToHtml(spec.body),
      editable: false,
      injectCSS: false,
      editorProps: { attributes: { 'aria-label': 'Spec metni içeriği', 'aria-readonly': 'true' } },
    },
    [spec.body],
  )

  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const counts: Record<number, number> = {}
    for (const [k, v] of Object.entries(comments ?? {})) counts[Number(k)] = v.length
    holder.set(showMeta ? { changed, counts, readOnly, onComment: (i) => setOpen(i) } : null)
    editor.view.dispatch(editor.state.tr.setMeta(paraKey, 'refresh'))
  }, [editor, holder, changed, comments, showMeta, readOnly])

  const list = open === null ? NONE : (comments?.[open] ?? NONE)

  const submit = () => {
    if (readOnly || open === null || !text.trim()) return
    addParaComment(spec.id, open, { id: `pc-${Date.now()}`, author: 'ceo', text: text.trim(), at: new Date().toISOString() })
    pushFlag({ channel: 'bildirim', title: 'Paragraf yorumu eklendi', description: 'Ajan görecek.' })
    setText('')
  }

  return (
    <>
      <div className="sp-prose" role="document" aria-label="Spec metni">
        <EditorContent editor={editor} />
      </div>
      <Modal
        open={open !== null}
        onClose={() => setOpen(null)}
        title={`Paragraf ${(open ?? 0) + 1} yorumları`}
        footer={
          <>
            <Button onClick={() => setOpen(null)}>Kapat</Button>
            {!readOnly && <Button variant="primary" onClick={submit} disabled={!text.trim()}>Yorum ekle</Button>}
          </>
        }
      >
        {open !== null && (
          <div className="u-display-grid_gap-12">
            <blockquote className="small u-margin-0_padding-left-12_border-left-3-solid-var-border-bold_white-space-pre-wrap">
              {blocks[open]?.raw}
            </blockquote>
            {changed.has(open) && <div className="sp-banner warn">Bu paragraf imzadan sonra değişti.</div>}
            {list.length === 0 && <p className="sp-note">Henüz yorum yok.</p>}
            {list.map((c) => (
              <div key={c.id} className="small">
                <b>{c.author === 'ceo' ? 'Siz' : c.author}</b> · <span className="subtlest">{relativeTime(c.at)}</span>
                <div>{c.text}</div>
              </div>
            ))}
            {!readOnly && <Textarea label="Yorumunuz" value={text} onChange={(e) => setText(e.target.value)} rows={3} />}
          </div>
        )}
      </Modal>
    </>
  )
}

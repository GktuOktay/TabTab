import { useRef, useState, type KeyboardEvent } from 'react'
import { Paperclip, Send, X } from 'lucide-react'
import { AutoTextarea, Button, Tooltip } from '../../ui'
import { useStore } from '../../mocks/store'
import { dyn } from '../../ui/dyn'

/** Mesaj kutusu: çok satır, @ bahis, ek, Enter gönder / Shift+Enter satır. */
export function Composer({ onSend, disabled }: { onSend: (text: string) => void; disabled?: boolean }) {
  const agents = useStore((s) => s.agents)
  const [text, setText] = useState('')
  const [files, setFiles] = useState<string[]>([])
  const [mention, setMention] = useState<{ start: number; q: string } | null>(null)
  const [active, setActive] = useState(0)
  const ta = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const options = mention ? agents.filter((a) => a.role.includes(mention.q.toLowerCase())) : []

  const detect = (value: string, caret: number) => {
    const m = value.slice(0, caret).match(/(?:^|\s)@([\w-]*)$/)
    setMention(m ? { start: caret - m[1].length - 1, q: m[1] } : null)
    setActive(0)
  }

  const pick = (role: string) => {
    if (!mention) return
    const caret = ta.current?.selectionStart ?? text.length
    const next = `${text.slice(0, mention.start)}@${role} ${text.slice(caret)}`
    setText(next)
    setMention(null)
    requestAnimationFrame(() => {
      const pos = mention.start + role.length + 2
      ta.current?.setSelectionRange(pos, pos)
      ta.current?.focus()
    })
  }

  const send = () => {
    const body = [text.trim(), ...files.map((f) => `Ek: ${f}`)].filter(Boolean).join('\n')
    if (!body) return
    onSend(body)
    setText('')
    setFiles([])
    setMention(null)
  }

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mention && options.length > 0) {
      const act: Record<string, () => void> = {
        ArrowDown: () => setActive((i) => (i + 1) % options.length),
        ArrowUp: () => setActive((i) => (i - 1 + options.length) % options.length),
        Enter: () => pick(options[active].role),
        Tab: () => pick(options[active].role),
        Escape: () => setMention(null),
      }
      if (act[e.key]) {
        e.preventDefault()
        act[e.key]()
        return
      }
      return
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      send()
    }
  }

  return (
    <div className="cmp">
      {mention && options.length > 0 && (
        <ul className="cmp-mention" role="listbox" aria-label="Ajan seç">
          {options.map((a, i) => (
            <li key={a.id} role="option" aria-selected={i === active} className={i === active ? 'on' : undefined} onMouseDown={(e) => {
                e.preventDefault()
                pick(a.role)
              }}>
              <span className="cmp-dot dv-bg" ref={dyn({ '--dv-bg': a.color })} aria-hidden="true" />@{a.role}
            </li>
          ))}
        </ul>
      )}
      {files.length > 0 && (
        <ul className="cmp-files" aria-label="Ekler">
          {files.map((f) => (
            <li key={f} className="chip">
              {f}
              <button type="button" aria-label={`${f} ekini kaldır`} onClick={() => setFiles((x) => x.filter((y) => y !== f))}>
                <X size={12} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="cmp-row">
        <AutoTextarea maxHeight="40vh"
          ref={ta}
          className="cmp-ta"
          aria-label="Mesaj"
          placeholder="Ajanlara yazın. @ ile ajan anın, Enter gönderir, Shift+Enter satır ekler."
          rows={2}
          value={text}
          disabled={disabled}
          onChange={(e) => {
            setText(e.target.value)
            detect(e.target.value, e.target.selectionStart)
          }}
          onKeyDown={onKey}
        />
        <input
          ref={fileRef}
          type="file"
          multiple
          hidden
          data-testid="attach"
          onChange={(e) => {
            const names = Array.from(e.target.files ?? []).map((f) => f.name)
            setFiles((x) => [...x, ...names.filter((nm) => !x.includes(nm))])
            e.target.value = ''
          }}
        />
        <Tooltip label="Dosya ekle">
          <Button variant="subtle" icon aria-label="Dosya ekle" onClick={() => fileRef.current?.click()}>
            <Paperclip size={16} strokeWidth={1.75} aria-hidden="true" />
          </Button>
        </Tooltip>
        <Button variant="primary" onClick={send} disabled={disabled || (!text.trim() && files.length === 0)}>
          <Send size={16} strokeWidth={1.75} aria-hidden="true" />
          Gönder
        </Button>
      </div>
      <div className="cmp-hint subtle">
        <kbd>Tab</kbd> <kbd>Tab</kbd> ile hızlı istek
      </div>
    </div>
  )
}

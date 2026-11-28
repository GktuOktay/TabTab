import { useEffect, useMemo, useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import type { Editor } from '@tiptap/core'
import { Bold, Code, GitBranch, Italic, Link2, List, ListChecks, MessageSquareText, Sparkles, Table2 } from 'lucide-react'
import { Button, Input, Segmented, Tooltip } from '../../ui'
import { WikiSuggest, type WikiItem } from '../b3/wikiSuggest'
import { pushFlag } from '../../ui/flags'
import { agentMention, baseExtensions, SlashCommand, type MenuBridge, type MentionItem, type SlashItem } from './extensions'
import { docToMd, mdToHtml, wordCount, type PMNode } from './md'
import './specs.css'
import { dyn, px } from '../../ui/dyn'

interface MenuState {
  kind: 'slash' | 'mention' | 'wiki'
  items: Array<{ id: string; label: string; hint?: string; glyph?: string }>
  rect: { left: number; bottom: number } | null
  pick: (i: number) => void
}

/** Editör uzantılarının güncel React durumuna eriştiği tek yer (render dışında güncellenir). */
class Hub {
  pin = ''
  slash: MenuBridge<SlashItem> | null = null
  mention: MenuBridge<MentionItem> | null = null
  wiki: MenuBridge<WikiItem> | null = null
  wikiSearch: ((q: string) => WikiItem[]) | null = null
  set(p: Partial<Pick<Hub, 'pin' | 'slash' | 'mention' | 'wiki' | 'wikiSearch'>>) {
    Object.assign(this, p)
  }
}
const NOOP = { start: () => undefined, exit: () => undefined, key: () => false }

const SAFE_HREF = /^(https?:\/\/|mailto:|\/|#)/i

function slashItems(getPinKey: () => string): SlashItem[] {
  return [
    { id: 'baslik', label: 'Başlık', hint: 'Büyük bölüm başlığı', run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run() },
    { id: 'alt', label: 'Alt başlık', hint: 'Küçük başlık', run: (e) => e.chain().focus().toggleHeading({ level: 3 }).run() },
    { id: 'liste', label: 'Madde listesi', hint: 'Noktalı liste', run: (e) => e.chain().focus().toggleBulletList().run() },
    { id: 'numarali', label: 'Numaralı liste', hint: '1. 2. 3.', run: (e) => e.chain().focus().toggleOrderedList().run() },
    { id: 'yapilacaklar', label: 'Yapılacaklar', hint: 'Onay kutulu liste', run: (e) => e.chain().focus().toggleTaskList().run() },
    { id: 'bilgi', label: 'Bilgi kutusu', hint: 'Vurgulu not', run: (e) => e.chain().focus().insertContent({ type: 'callout', attrs: { tone: 'info' }, content: [{ type: 'paragraph' }] }).run() },
    { id: 'kod', label: 'Kod', hint: 'Sabit aralıklı blok', run: (e) => e.chain().focus().toggleCodeBlock().run() },
    { id: 'tablo', label: 'Tablo', hint: '2 × 2 tablo', run: (e) => insertTable(e) },
    { id: 'mermaid', label: 'Mermaid diyagramı', hint: 'Akış, sequence, ER… (kod bloğu)', run: (e) => insertCode(e, 'mermaid', 'flowchart LR\n  A[Başla] --> B[Bitir]') },
    { id: 'dot', label: 'Graphviz (dot)', hint: 'digraph (kod bloğu)', run: (e) => insertCode(e, 'dot', 'digraph G {\n  A -> B\n}') },
    { id: 'diyagram', label: 'Diyagram', hint: 'Yer tutucu; canvas bağlanır', run: (e) => e.chain().focus().insertContent({ type: 'diagram' }).run() },
    { id: 'soru', label: 'Soru iğnele', hint: 'Açık soruyu bu satıra bağla', run: (e) => e.chain().focus().insertContent({ type: 'questionPin', attrs: { key: getPinKey() } }).run() },
  ]
}

function insertCode(e: Editor, language: string, text: string) {
  e.chain().focus().insertContent({ type: 'codeBlock', attrs: { language }, content: [{ type: 'text', text }] }).run()
}

function insertTable(e: Editor) {
  const cell = { type: 'tableCell', content: [{ type: 'paragraph' }] }
  const row = { type: 'tableRow', content: [cell, cell] }
  e.chain().focus().insertContent({ type: 'table', content: [row, row] }).run()
}

export interface DocEditorProps {
  initialMd: string
  readOnly?: boolean
  /** Açık sorulardan iğnelenecek ilk anahtar. */
  pinKey: string
  /** Yazma durdurulunca (600 ms) ya da bileşen kapanırken çağrılır. */
  onSave?: (md: string) => void
  /** Her değişiklikte hemen çağrılır (açık "kaydet" düğmesi olan ekranlar için). */
  onChange?: (md: string) => void
  /** Durum çubuğu metnini değiştirir (örn. "Taslak: henüz sürüm değil"). */
  statusText?: string
  /** `[[` ile bağ önerisi (belge/iş/spec). Verilmezse öneri kapalı. */
  wikiSearch?: (query: string) => WikiItem[]
  /** Blok modu bu belgeyi kayıpsız gösteremiyorsa (iç içe liste, görsel…) markdown modunda aç ve blok geçişini engelle. */
  guardLossless?: boolean
}

const flat = (md: string) => md.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n{2,}/g, '\n\n').trim()

export function DocEditor({ initialMd, readOnly = false, pinKey, onSave, onChange, statusText, wikiSearch, guardLossless = false }: DocEditorProps) {
  const [mode, setMode] = useState<'blok' | 'md'>('blok')
  const [mdText, setMdText] = useState(initialMd)
  const [saved, setSaved] = useState<'saved' | 'saving'>('saved')
  const [words, setWords] = useState(() => wordCount(initialMd))
  const [comments, setComments] = useState(0)
  const [sel, setSel] = useState<{ left: number; top: number } | null>(null)
  const [linkOpen, setLinkOpen] = useState(false)
  const [href, setHref] = useState('')
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [idx, setIdx] = useState(0)
  const [notice, setNotice] = useState('')
  const hasWiki = !!wikiSearch

  const wrapRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<MenuState | null>(null)
  const idxRef = useRef(0)
  const [hub] = useState(() => new Hub())
  const timer = useRef<number | null>(null)
  const pending = useRef<string | null>(null)
  const onSaveRef = useRef(onSave)
  const onChangeRef = useRef(onChange)

  useEffect(() => {
    menuRef.current = menu
    idxRef.current = idx
    hub.set({ pin: pinKey })
    onSaveRef.current = onSave
    onChangeRef.current = onChange
    hub.set({ wikiSearch: wikiSearch ?? null })
  })

  const queueSave = (md: string) => {
    pending.current = md
    onChangeRef.current?.(md)
    setSaved('saving')
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      onSaveRef.current?.(md)
      pending.current = null
      setSaved('saved')
    }, 600)
  }
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current)
      if (pending.current !== null) onSaveRef.current?.(pending.current)
    },
    [],
  )

  const makeBridge = <T extends { id: string; label: string }>(kind: MenuState['kind'], toRow: (t: T) => MenuState['items'][number]): MenuBridge<T> => ({
    start: (p) => {
      const r = p.clientRect?.()
      setMenu({ kind, items: p.items.map(toRow), rect: r ? { left: r.left, bottom: r.bottom } : null, pick: (i) => { const it = p.items[i]; if (it) p.command(it) } })
      setIdx(0)
    },
    exit: () => setMenu(null),
    key: (e) => {
      const m = menuRef.current
      if (!m || m.kind !== kind || m.items.length === 0) return false
      if (e.key === 'ArrowDown') { setIdx((i) => (i + 1) % m.items.length); return true }
      if (e.key === 'ArrowUp') { setIdx((i) => (i - 1 + m.items.length) % m.items.length); return true }
      if (e.key === 'Enter' || e.key === 'Tab') { m.pick(idxRef.current); return true }
      return false
    },
  })
  useEffect(() => {
    hub.set({
      slash: makeBridge<SlashItem>('slash', (t) => ({ id: t.id, label: t.label, hint: t.hint, glyph: t.label.slice(0, 1) })),
      mention: makeBridge<MentionItem>('mention', (t) => ({ id: t.id, label: `@${t.label}`, glyph: '@' })),
      wiki: makeBridge<WikiItem>('wiki', (t) => ({ id: t.id, label: t.label, hint: `${t.hint} · ${t.key}`, glyph: t.hint.slice(0, 1) })),
    })
  })

  const extensions = useMemo(
    () => [
      ...baseExtensions(
        [
          SlashCommand.configure({
            items: slashItems(() => hub.pin),
            bridge: () => hub.slash ?? NOOP,
          }),
          ...(hasWiki ? [WikiSuggest.configure({ search: (q: string) => hub.wikiSearch?.(q) ?? [], bridge: () => hub.wiki ?? NOOP })] : []),
        ],
        'Yazmaya başlayın ya da / ile blok ekleyin',
        agentMention(() => hub.mention ?? NOOP),
      ),
    ],
    [hub, hasWiki],
  )

  const editor = useEditor({
    extensions,
    content: mdToHtml(initialMd),
    editable: !readOnly,
    injectCSS: false,
    onCreate: ({ editor: e }) => {
      if (guardLossless && flat(docToMd(e.getJSON() as PMNode)) !== flat(initialMd)) {
        setMode('md')
        setNotice('Bu belge blok modunda kayıpsız gösterilemiyor (örn. iç içe liste ya da görsel); markdown modunda düzenleyin.')
      }
    },
    editorProps: { attributes: { 'aria-label': 'Belge metni', 'aria-multiline': 'true', role: 'textbox' } },
    onUpdate: ({ editor: e, transaction: tr }) => {
      if (!tr.docChanged) return // adım yok: kullanıcı değişikliği değil (başlangıç ya da seçim)
      setWords(wordCount(e.getText()))
      queueSave(docToMd(e.getJSON() as PMNode))
    },
  })

  useEffect(() => {
    editor?.setEditable(!readOnly)
  }, [editor, readOnly])

  useEffect(() => {
    if (!editor) return
    const update = () => {
      const { from, empty } = editor.state.selection
      if (empty || !editor.isEditable || !wrapRef.current) {
        setSel(null)
        setLinkOpen(false)
        return
      }
      try {
        const c = editor.view.coordsAtPos(from)
        const w = wrapRef.current.getBoundingClientRect()
        setSel({ left: Math.max(8, c.left - w.left), top: Math.max(4, c.top - w.top - 44) })
      } catch {
        setSel(null)
      }
    }
    editor.on('selectionUpdate', update)
    return () => {
      editor.off('selectionUpdate', update)
    }
  }, [editor])

  const switchMode = (m: 'blok' | 'md') => {
    if (!editor || m === mode) return
    if (m === 'md') setMdText(docToMd(editor.getJSON() as PMNode))
    else {
      editor.commands.setContent(mdToHtml(mdText), { emitUpdate: false })
      if (guardLossless && flat(docToMd(editor.getJSON() as PMNode)) !== flat(mdText)) {
        setNotice('Bu markdown blok modunda kayıpsız gösterilemiyor; markdown modunda kalındı.')
        return
      }
      setNotice('')
      setWords(wordCount(editor.getText()))
      queueSave(mdText)
    }
    setMode(m)
  }

  const applyLink = () => {
    if (!editor) return
    const v = href.trim()
    if (v && SAFE_HREF.test(v)) editor.chain().focus().setLink({ href: v }).run()
    else if (!v) editor.chain().focus().unsetLink().run()
    else pushFlag({ channel: 'hata', title: 'Bağlantı geçersiz', description: 'https://, mailto: ya da / ile başlamalı.' })
    setLinkOpen(false)
    setHref('')
  }

  const tb = (label: string, icon: React.ReactNode, run: (e: Editor) => void, active?: boolean) => (
    <Tooltip label={label}>
      <Button variant="subtle" size="sm" icon aria-label={label} selected={active} disabled={!editor || mode === 'md'} onClick={() => editor && run(editor)}>
        {icon}
      </Button>
    </Tooltip>
  )
  const ic = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const

  return (
    <div className="ed-wrap" ref={wrapRef}>
      {!readOnly && (
        <div className="ed-bar" role="toolbar" aria-label="Biçim çubuğu">
          <Segmented<'blok' | 'md'> aria-label="Editör modu" value={mode} onChange={switchMode} options={[{ value: 'blok', label: 'Blok' }, { value: 'md', label: 'Markdown' }]} />
          <span className="vsep" />
          {tb('Başlık', <b className="u-font-size-12">H</b>, (e) => e.chain().focus().toggleHeading({ level: 2 }).run(), editor?.isActive('heading'))}
          {tb('Kalın', <Bold {...ic} />, (e) => e.chain().focus().toggleBold().run(), editor?.isActive('bold'))}
          {tb('İtalik', <Italic {...ic} />, (e) => e.chain().focus().toggleItalic().run(), editor?.isActive('italic'))}
          {tb('Liste', <List {...ic} />, (e) => e.chain().focus().toggleBulletList().run(), editor?.isActive('bulletList'))}
          {tb('Yapılacaklar', <ListChecks {...ic} />, (e) => e.chain().focus().toggleTaskList().run(), editor?.isActive('taskList'))}
          {tb('Kod', <Code {...ic} />, (e) => e.chain().focus().toggleCodeBlock().run(), editor?.isActive('codeBlock'))}
          {tb('Tablo', <Table2 {...ic} />, insertTable)}
          <span className="vsep" />
          {tb('Diyagram', <GitBranch {...ic} />, (e) => e.chain().focus().insertContent({ type: 'diagram' }).run())}
          {tb('Soru iğnele', <MessageSquareText {...ic} />, (e) => e.chain().focus().insertContent({ type: 'questionPin', attrs: { key: hub.pin } }).run())}
          <span className="grow" />
          <span className="small" role="status" aria-live="polite">{statusText ?? (saved === 'saving' ? 'Kaydediliyor…' : 'Kaydedildi · az önce')}</span>
        </div>
      )}
      {notice && <p role="status" className="small">{notice}</p>}
      <div className="ed-canvas">
        <div className="sp-prose" hidden={mode === 'md'}>
          <EditorContent editor={editor} />
        </div>
        {mode === 'md' && (
          // eslint-disable-next-line no-restricted-syntax -- mono Markdown editörü: .input kutusu ve otomatik yükseklik istemiyor; odak stili .ed-md'de
          <textarea
            className="ed-md"
            aria-label="Markdown metni"
            spellCheck={false}
            value={mdText}
            onChange={(e) => {
              setMdText(e.target.value)
              setWords(wordCount(e.target.value))
              queueSave(e.target.value)
            }}
          />
        )}
        {sel && mode === 'blok' && !readOnly && (
          <div className="ed-sel dv-l dv-t" ref={dyn({ '--dv-l': px(sel.left), '--dv-t': px(sel.top) })} role="toolbar" aria-label="Seçili metin" onMouseDown={(e) => { if (!(e.target instanceof HTMLInputElement)) e.preventDefault() }}>
            {linkOpen ? (
              <Input aria-label="Bağlantı adresi" placeholder="https://" value={href} onChange={(e) => setHref(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); applyLink() } else if (e.key === 'Escape') setLinkOpen(false) }} autoFocus />
            ) : (
              <>
                <Button variant="subtle" size="sm" icon aria-label="Kalın" onClick={() => editor?.chain().focus().toggleBold().run()}><Bold size={14} strokeWidth={1.75} aria-hidden="true" /></Button>
                <Button variant="subtle" size="sm" icon aria-label="İtalik" onClick={() => editor?.chain().focus().toggleItalic().run()}><Italic size={14} strokeWidth={1.75} aria-hidden="true" /></Button>
                <Button variant="subtle" size="sm" icon aria-label="Bağlantı" onClick={() => setLinkOpen(true)}><Link2 size={14} strokeWidth={1.75} aria-hidden="true" /></Button>
                <Button variant="subtle" size="sm" onClick={() => { setComments((c) => c + 1); pushFlag({ channel: 'bildirim', title: 'Yorum eklendi', description: 'Seçili metne yorum bağlandı; ajan görecek.' }) }}>
                  <MessageSquareText size={14} strokeWidth={1.75} aria-hidden="true" /> Yorum
                </Button>
                <Button variant="subtle" size="sm" onClick={() => pushFlag({ channel: 'bildirim', title: 'Ajana soruldu', description: 'business-analyst seçili metni açıklayacak.' })}>
                  <Sparkles size={14} strokeWidth={1.75} aria-hidden="true" /> Ajana sor
                </Button>
              </>
            )}
          </div>
        )}
      </div>
      <div className="ed-foot">
        <span>{words} kelime</span>
        <span>·</span>
        <span>{comments} yorum</span>
        <span className="grow" />
        {!readOnly && <span className="hide-m"><kbd>/</kbd> blok · <kbd>@</kbd> ajan bahset</span>}
      </div>
      {menu && menu.items.length > 0 && (
        <div className="ed-slash dv-l dv-t" role="listbox" aria-label={menu.kind === 'slash' ? 'Blok menüsü' : menu.kind === 'wiki' ? 'Bağlantı önerisi' : 'Ajan bahsi'} ref={dyn({ '--dv-l': px(Math.min(menu.rect?.left ?? 24, window.innerWidth - 296)), '--dv-t': px((menu.rect?.bottom ?? 120) + 4) })} onMouseDown={(e) => e.preventDefault()}>
          {menu.items.map((it, i) => (
            <div key={it.id} role="option" aria-selected={i === idx} onClick={() => menu.pick(i)} onMouseEnter={() => setIdx(i)}>
              <span className="bi" aria-hidden="true">{it.glyph}</span>
              <span>{it.label}{it.hint && <small>{it.hint}</small>}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

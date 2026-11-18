import { useEffect } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import { Bold, Heading2, Italic, List, ListOrdered } from 'lucide-react'
import { Button } from '../../ui'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const inline = (s: string) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')

/** Küçük markdown alt kümesi -> HTML (başlık, madde listesi, numaralı liste, paragraf). */
export function mdToHtml(md: string): string {
  const out: string[] = []
  let list: 'ul' | 'ol' | null = null
  const close = () => {
    if (list) out.push(`</${list}>`)
    list = null
  }
  for (const line of md.split('\n')) {
    const h = /^(#{1,3})\s+(.*)$/.exec(line)
    const ul = /^[-*]\s+(.*)$/.exec(line)
    const ol = /^\d+\.\s+(.*)$/.exec(line)
    if (h) { close(); out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`) }
    else if (ul || ol) {
      const kind = ul ? 'ul' : 'ol'
      if (list !== kind) { close(); out.push(`<${kind}>`); list = kind }
      out.push(`<li><p>${inline((ul ?? ol)![1])}</p></li>`)
    } else if (line.trim()) { close(); out.push(`<p>${inline(line)}</p>`) }
    else close()
  }
  close()
  return out.join('')
}

interface PM { type?: string; text?: string; content?: PM[]; attrs?: { level?: number }; marks?: Array<{ type: string }> }

function inlineMd(n: PM): string {
  const t = n.text ?? (n.content ?? []).map(inlineMd).join('')
  const marks = (n.marks ?? []).map((m) => m.type)
  if (marks.includes('code')) return `\`${t}\``
  if (marks.includes('bold')) return `**${t}**`
  if (marks.includes('italic')) return `*${t}*`
  return t
}

/** TipTap JSON -> markdown. */
export function docToMd(doc: PM): string {
  const blocks = (doc.content ?? []).map((b) => {
    const kids = b.content ?? []
    switch (b.type) {
      case 'heading': return `${'#'.repeat(b.attrs?.level ?? 2)} ${kids.map(inlineMd).join('')}`
      case 'bulletList': return kids.map((li) => `- ${(li.content ?? []).map((p) => (p.content ?? []).map(inlineMd).join('')).join(' ')}`).join('\n')
      case 'orderedList': return kids.map((li, i) => `${i + 1}. ${(li.content ?? []).map((p) => (p.content ?? []).map(inlineMd).join('')).join(' ')}`).join('\n')
      case 'codeBlock': return '```\n' + kids.map((k) => k.text ?? '').join('') + '\n```'
      default: return kids.map(inlineMd).join('')
    }
  })
  return blocks.filter((b) => b.trim()).join('\n\n')
}

export function IssueEditor({ value, onSave, readOnly = false }: { value: string; onSave: (md: string) => void; readOnly?: boolean }) {
  const editor = useEditor({
    extensions: [StarterKit, Placeholder.configure({ placeholder: 'Açıklama ekleyin…' })],
    content: mdToHtml(value),
    editable: !readOnly,
    injectCSS: false,
    editorProps: { attributes: { 'aria-label': 'Açıklama', 'aria-multiline': 'true', role: 'textbox' } },
    onBlur: ({ editor: e }) => {
      const md = docToMd(e.getJSON() as PM)
      if (md !== value.trim()) onSave(md)
    },
  })
  useEffect(() => {
    if (editor && !editor.isFocused && docToMd(editor.getJSON() as PM) !== value.trim()) editor.commands.setContent(mdToHtml(value))
  }, [value, editor])
  if (!editor) return null
  const tb = (label: string, icon: React.ReactNode, run: () => void, active: boolean) => (
    <Button size="sm" variant="subtle" icon aria-label={label} aria-pressed={active} onClick={run}>{icon}</Button>
  )
  return (
    <div className="is-editor">
      {!readOnly && (
        <div className="is-editor-bar" role="toolbar" aria-label="Biçim">
          {tb('Kalın', <Bold size={14} strokeWidth={1.75} aria-hidden="true" />, () => editor.chain().focus().toggleBold().run(), editor.isActive('bold'))}
          {tb('İtalik', <Italic size={14} strokeWidth={1.75} aria-hidden="true" />, () => editor.chain().focus().toggleItalic().run(), editor.isActive('italic'))}
          {tb('Başlık', <Heading2 size={14} strokeWidth={1.75} aria-hidden="true" />, () => editor.chain().focus().toggleHeading({ level: 2 }).run(), editor.isActive('heading'))}
          {tb('Madde listesi', <List size={14} strokeWidth={1.75} aria-hidden="true" />, () => editor.chain().focus().toggleBulletList().run(), editor.isActive('bulletList'))}
          {tb('Numaralı liste', <ListOrdered size={14} strokeWidth={1.75} aria-hidden="true" />, () => editor.chain().focus().toggleOrderedList().run(), editor.isActive('orderedList'))}
        </div>
      )}
      <EditorContent editor={editor} />
    </div>
  )
}

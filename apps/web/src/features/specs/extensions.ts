import { Extension, Node, mergeAttributes, type Editor } from '@tiptap/core'
import type { AnyExtension } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Mention from '@tiptap/extension-mention'
import Placeholder from '@tiptap/extension-placeholder'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import Suggestion, { type SuggestionKeyDownProps, type SuggestionProps } from '@tiptap/suggestion'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { AGENT_ROLES } from './md'

export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'paragraph+',
  defining: true,
  addAttributes() {
    return { tone: { default: 'info', parseHTML: (el) => el.getAttribute('data-tone') ?? 'info', renderHTML: (a) => ({ 'data-tone': a.tone as string }) } }
  },
  parseHTML() {
    return [{ tag: 'div[data-type="callout"]' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'callout', class: 'callout' }), 0]
  },
})

export const DiagramBlock = Node.create({
  name: 'diagram',
  group: 'block',
  atom: true,
  selectable: true,
  parseHTML() {
    return [{ tag: 'div[data-type="diagram"]' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'diagram', class: 'diagram' }), 'Diyagram yer tutucu · Mimari sayfasındaki canvas buraya bağlanır']
  },
})

export const QuestionPin = Node.create({
  name: 'questionPin',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes() {
    return { key: { default: 'S-?', parseHTML: (el) => el.getAttribute('data-key') ?? 'S-?' } }
  },
  parseHTML() {
    return [{ tag: 'span[data-type="question-pin"]' }]
  },
  renderHTML({ node, HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-type': 'question-pin', 'data-key': node.attrs.key as string, class: 'pin' }), `${node.attrs.key as string} · cevap bekliyor`]
  },
})

export const Table = Node.create({
  name: 'table',
  group: 'block',
  content: 'tableRow+',
  isolating: true,
  parseHTML() {
    return [{ tag: 'table' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['table', mergeAttributes(HTMLAttributes, { class: 'ed-table' }), ['tbody', 0]]
  },
})
export const TableRow = Node.create({
  name: 'tableRow',
  content: 'tableCell+',
  parseHTML() {
    return [{ tag: 'tr' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['tr', HTMLAttributes, 0]
  },
})
export const TableCell = Node.create({
  name: 'tableCell',
  content: 'paragraph+',
  isolating: true,
  parseHTML() {
    return [{ tag: 'td' }, { tag: 'th' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['td', HTMLAttributes, 0]
  },
})

/* ---------- salt okunur görünüm: değişen paragraf işareti + paragraf yorum düğmesi ---------- */

export interface ParaMeta {
  /** Üst düzey blok sırası → imzadan sonra değişti. */
  changed: ReadonlySet<number>
  /** Blok sırası → yorum sayısı. */
  counts: Readonly<Record<number, number>>
  /** Arşivli proje: yorum yok olan paragrafa "yorum ekle" düğmesi çizilmez. */
  readOnly?: boolean
  onComment: (index: number) => void
}

export const paraKey = new PluginKey('para-meta')

export const ParaMarks = Extension.create<{ getMeta: () => ParaMeta | null }>({
  name: 'paraMarks',
  addOptions() {
    return { getMeta: () => null }
  },
  addProseMirrorPlugins() {
    const { getMeta } = this.options
    return [
      new Plugin({
        key: paraKey,
        props: {
          decorations(state) {
            const meta = getMeta()
            if (!meta) return DecorationSet.empty
            const decos: Decoration[] = []
            state.doc.forEach((node, offset, index) => {
              if (meta.changed.has(index)) decos.push(Decoration.node(offset, offset + node.nodeSize, { class: 'para-changed', 'data-changed': 'Imzadan sonra değişti' }))
              const count = meta.counts[index] ?? 0
              if (meta.readOnly && !count) return
              decos.push(
                Decoration.widget(
                  offset,
                  () => {
                    const wrap = document.createElement('div')
                    wrap.className = 'para-gutter'
                    wrap.contentEditable = 'false'
                    const b = document.createElement('button')
                    b.type = 'button'
                    b.className = 'para-cmt' + (count ? ' has' : '')
                    b.setAttribute('aria-label', count ? `Paragraf ${index + 1}: ${count} yorum, aç` : `Paragraf ${index + 1}: yorum ekle`)
                    b.textContent = count ? String(count) : '+'
                    b.addEventListener('click', () => meta.onComment(index))
                    wrap.appendChild(b)
                    return wrap
                  },
                  { side: -1, key: `pc-${index}-${count}` },
                ),
              )
            })
            return DecorationSet.create(state.doc, decos)
          },
        },
      }),
    ]
  },
})

/* ---------- editör: / blok menüsü ve @ ajan bahsi ---------- */

export interface SlashItem {
  id: string
  label: string
  hint: string
  run: (editor: Editor) => void
}

export interface MenuBridge<T> {
  start: (p: SuggestionProps<T>) => void
  exit: () => void
  key: (e: KeyboardEvent) => boolean
}

function makeRender<T>(bridge: () => MenuBridge<T>) {
  return () => ({
    onStart: (p: SuggestionProps<T>) => bridge().start(p),
    onUpdate: (p: SuggestionProps<T>) => bridge().start(p),
    onExit: () => bridge().exit(),
    onKeyDown: ({ event }: SuggestionKeyDownProps) => bridge().key(event),
  })
}

export const SlashCommand = Extension.create<{ items: SlashItem[]; bridge: () => MenuBridge<SlashItem> }>({
  name: 'slashCommand',
  addOptions() {
    return { items: [], bridge: () => ({ start: () => undefined, exit: () => undefined, key: () => false }) }
  },
  addProseMirrorPlugins() {
    const { items, bridge } = this.options
    return [
      Suggestion<SlashItem, SlashItem>({
        editor: this.editor,
        pluginKey: new PluginKey('slash'),
        char: '/',
        startOfLine: false,
        items: ({ query }) => {
          const q = query.toLocaleLowerCase('tr')
          return items.filter((i) => !q || i.label.toLocaleLowerCase('tr').includes(q) || i.id.includes(q))
        },
        command: ({ editor, range, props }) => {
          editor.chain().focus().deleteRange(range).run()
          props.run(editor)
        },
        render: makeRender(bridge),
      }),
    ]
  },
})

export interface MentionItem {
  id: string
  label: string
}

export function agentMention(bridge: () => MenuBridge<MentionItem>) {
  return Mention.configure({
    HTMLAttributes: { class: 'mention' },
    suggestion: {
      char: '@',
      items: ({ query }) => AGENT_ROLES.filter((r) => r.includes(query.toLocaleLowerCase('tr'))).map((r) => ({ id: r, label: r })),
      render: makeRender<MentionItem>(bridge),
    },
  })
}

export function baseExtensions(extra: AnyExtension[] = [], placeholder?: string, mention?: AnyExtension): AnyExtension[] {
  return [
    StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: { openOnClick: false, autolink: false } }),
    TaskList,
    TaskItem.configure({ nested: false }),
    mention ?? Mention.configure({ HTMLAttributes: { class: 'mention' } }),
    Callout,
    DiagramBlock,
    QuestionPin,
    Table,
    TableRow,
    TableCell,
    ...(placeholder ? [Placeholder.configure({ placeholder })] : []),
    ...extra,
  ]
}

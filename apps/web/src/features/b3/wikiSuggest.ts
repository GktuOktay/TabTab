import { Extension } from '@tiptap/core'
import Suggestion from '@tiptap/suggestion'
import { PluginKey } from '@tiptap/pm/state'
import type { MenuBridge } from '../specs/extensions'

// WP-5: editörde `[[` yazınca belge/iş/spec önerir; seçilince `[[ANAHTAR]]` metni eklenir (kayıpsız markdown).

export interface WikiItem {
  id: string
  label: string
  /** Tür adı (Belge, İş, Spec). */
  hint: string
  /** Eklenecek hedef (anahtar). */
  key: string
}

export const WikiSuggest = Extension.create<{ search: (q: string) => WikiItem[]; bridge: () => MenuBridge<WikiItem> }>({
  name: 'wikiSuggest',
  addOptions() {
    return { search: () => [], bridge: () => ({ start: () => undefined, exit: () => undefined, key: () => false }) }
  },
  addProseMirrorPlugins() {
    const { search, bridge } = this.options
    return [
      Suggestion<WikiItem, WikiItem>({
        editor: this.editor,
        pluginKey: new PluginKey('wiki-suggest'),
        char: '[[',
        allowedPrefixes: null,
        items: ({ query }) => search(query),
        command: ({ editor, range, props }) => {
          editor.chain().focus().deleteRange(range).insertContent(`[[${props.key}]] `).run()
        },
        render: () => ({
          onStart: (p) => bridge().start(p),
          onUpdate: (p) => bridge().start(p),
          onExit: () => bridge().exit(),
          onKeyDown: ({ event }) => bridge().key(event),
        }),
      }),
    ]
  },
})

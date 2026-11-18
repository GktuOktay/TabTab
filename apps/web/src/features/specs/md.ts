/** Sade markdown ⇄ HTML/JSON dönüştürücü (blok ve markdown modları arasında geçiş için). Bağımlılık yok. */

export interface Block {
  raw: string
  html: string
}

export const AGENT_ROLES = ['business-analyst', 'software-architect', 'qa-engineer', 'appsec', 'react-engineer', 'devops-sre', 'delivery-manager', 'spec-critic'] as const

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const ROLE_RE = new RegExp(`@(${AGENT_ROLES.join('|')})(?![\\w-])`, 'g')

export function inlineHtml(s: string): string {
  let t = esc(s)
  t = t.replace(/`([^`]+)`/g, '<code>$1</code>')
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  t = t.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
  t = t.replace(/\[([^\]]+)\]\((https?:[^)\s]+|mailto:[^)\s]+|[/#][^)\s]*)\)/g, '<a href="$2">$1</a>')
  t = t.replace(/\{\{q:([^}]+)\}\}/g, '<span data-type="question-pin" data-key="$1"></span>')
  t = t.replace(ROLE_RE, '<span data-type="mention" data-id="$1" data-label="$1">@$1</span>')
  return t
}

const isBlockStart = (l: string) => /^(#{1,3}\s|```|>|\||\s*[-*]\s|\s*\d+[.)]\s|\{\{diagram|---$)/.test(l)

/** Markdown'ı üst düzey bloklara böler; her blok tam bir ProseMirror üst düğümüne karşılık gelir. */
export function parseBlocks(md: string): Block[] {
  const lines = md.replace(/\r\n?/g, '\n').split('\n')
  const out: Block[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      i++
      continue
    }
    if (/^```/.test(line)) {
      const lang = /^```\s*([\w-]{1,20})/.exec(line)?.[1] ?? ''
      const body: string[] = []
      i++
      while (i < lines.length && !/^```/.test(lines[i])) body.push(lines[i++])
      i++
      out.push({ raw: '```' + lang + '\n' + body.join('\n') + '\n```', html: `<pre><code${lang ? ` class="language-${lang}"` : ''}>${esc(body.join('\n'))}</code></pre>` })
      continue
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(line)
    if (h) {
      out.push({ raw: line, html: `<h${h[1].length}>${inlineHtml(h[2])}</h${h[1].length}>` })
      i++
      continue
    }
    if (/^---$/.test(line)) {
      out.push({ raw: line, html: '<hr>' })
      i++
      continue
    }
    if (/^\{\{diagram/.test(line)) {
      out.push({ raw: line, html: '<div data-type="diagram"></div>' })
      i++
      continue
    }
    if (/^\|/.test(line)) {
      const rows: string[] = []
      while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++])
      const cells = rows.filter((r) => !/^\|\s*:?-{2,}/.test(r)).map((r) => r.replace(/^\||\|\s*$/g, '').split('|').map((c) => c.trim()))
      const html = '<table><tbody>' + cells.map((r) => '<tr>' + r.map((c) => `<td><p>${inlineHtml(c)}</p></td>`).join('') + '</tr>').join('') + '</tbody></table>'
      out.push({ raw: rows.join('\n'), html })
      continue
    }
    if (/^>/.test(line)) {
      const q: string[] = []
      while (i < lines.length && /^>/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ''))
      const c = /^\[!(info|warn)\]\s*(.*)$/.exec(q[0])
      if (c) {
        const rest = [c[2], ...q.slice(1)].filter(Boolean)
        out.push({ raw: q.map((x, k) => (k === 0 ? `> ${x}` : `> ${x}`)).join('\n'), html: `<div data-type="callout" data-tone="${c[1]}">${rest.map((p) => `<p>${inlineHtml(p)}</p>`).join('') || '<p></p>'}</div>` })
      } else {
        out.push({ raw: q.map((x) => `> ${x}`).join('\n'), html: `<blockquote>${q.map((p) => `<p>${inlineHtml(p)}</p>`).join('')}</blockquote>` })
      }
      continue
    }
    if (/^\s*[-*]\s+\[[ xX]\]\s/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*[-*]\s+\[[ xX]\]\s/.test(lines[i])) items.push(lines[i++])
      const html = '<ul data-type="taskList">' + items.map((l) => {
        const m = /^\s*[-*]\s+\[([ xX])\]\s(.*)$/.exec(l)!
        return `<li data-type="taskItem" data-checked="${m[1] !== ' '}"><p>${inlineHtml(m[2])}</p></li>`
      }).join('') + '</ul>'
      out.push({ raw: items.join('\n'), html })
      continue
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) items.push(lines[i++])
      out.push({ raw: items.join('\n'), html: '<ul>' + items.map((l) => `<li><p>${inlineHtml(l.replace(/^\s*[-*]\s+/, ''))}</p></li>`).join('') + '</ul>' })
      continue
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) items.push(lines[i++])
      out.push({ raw: items.join('\n'), html: '<ol>' + items.map((l) => `<li><p>${inlineHtml(l.replace(/^\s*\d+[.)]\s+/, ''))}</p></li>`).join('') + '</ol>' })
      continue
    }
    const para: string[] = [line]
    i++
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) para.push(lines[i++])
    out.push({ raw: para.join('\n'), html: `<p>${para.map(inlineHtml).join('<br>')}</p>` })
  }
  return out
}

export function mdToHtml(md: string): string {
  return parseBlocks(md).map((b) => b.html).join('')
}

/* ---------- ProseMirror JSON → markdown ---------- */

export interface PMNode {
  type: string
  attrs?: Record<string, unknown>
  content?: PMNode[]
  text?: string
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>
}

function inlineMd(n: PMNode): string {
  if (n.type === 'text') {
    let t = n.text ?? ''
    for (const m of n.marks ?? []) {
      if (m.type === 'bold') t = `**${t}**`
      else if (m.type === 'italic') t = `*${t}*`
      else if (m.type === 'code') t = `\`${t}\``
      else if (m.type === 'link') t = `[${t}](${String(m.attrs?.href ?? '')})`
    }
    return t
  }
  if (n.type === 'mention') return `@${String(n.attrs?.id ?? n.attrs?.label ?? '')}`
  if (n.type === 'questionPin') return `{{q:${String(n.attrs?.key ?? '')}}}`
  if (n.type === 'hardBreak') return '\n'
  return (n.content ?? []).map(inlineMd).join('')
}

const inl = (n: PMNode) => (n.content ?? []).map(inlineMd).join('')

function blockMd(n: PMNode): string {
  const kids = n.content ?? []
  switch (n.type) {
    case 'heading':
      return `${'#'.repeat(Number(n.attrs?.level ?? 2))} ${inl(n)}`
    case 'paragraph':
      return inl(n)
    case 'bulletList':
      return kids.map((li) => `- ${inl(li.content?.[0] ?? { type: 'paragraph' })}`).join('\n')
    case 'orderedList':
      return kids.map((li, k) => `${k + 1}. ${inl(li.content?.[0] ?? { type: 'paragraph' })}`).join('\n')
    case 'taskList':
      return kids.map((li) => `- [${li.attrs?.checked ? 'x' : ' '}] ${inl(li.content?.[0] ?? { type: 'paragraph' })}`).join('\n')
    case 'codeBlock':
      return '```' + (typeof n.attrs?.language === 'string' ? n.attrs.language : '') + '\n' + kids.map((k) => k.text ?? '').join('') + '\n```'
    case 'blockquote':
      return kids.map((p) => `> ${inl(p)}`).join('\n')
    case 'callout':
      return kids.map((p, k) => (k === 0 ? `> [!${String(n.attrs?.tone ?? 'info')}] ${inl(p)}` : `> ${inl(p)}`)).join('\n')
    case 'diagram':
      return '{{diagram}}'
    case 'horizontalRule':
      return '---'
    case 'table': {
      const rows = kids.map((r) => '| ' + (r.content ?? []).map((c) => (c.content ?? []).map(inl).join(' ')).join(' | ') + ' |')
      if (rows.length > 1) {
        const cols = (kids[0].content ?? []).length
        rows.splice(1, 0, '|' + ' --- |'.repeat(cols))
      }
      return rows.join('\n')
    }
    default:
      return inl(n)
  }
}

export function docToMd(doc: PMNode): string {
  return (doc.content ?? []).map(blockMd).join('\n\n').trim() + '\n'
}

/** Kelime sayısı (markdown işaretlerini saymadan). */
export function wordCount(text: string): number {
  const t = text.replace(/[#>*`|[\]{}()_-]+/g, ' ').trim()
  return t ? t.split(/\s+/).length : 0
}

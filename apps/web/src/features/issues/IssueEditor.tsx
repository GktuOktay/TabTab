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

/** Açıklama: salt okunur markdown gösterimi. */
export function IssueEditor({ value }: { value: string }) {
  return value.trim()
    ? <div className="is-editor"><div className="is-md" role="document" aria-label="Açıklama" dangerouslySetInnerHTML={{ __html: mdToHtml(value) }} /></div>
    : <p className="subtle">Açıklama yok.</p>
}

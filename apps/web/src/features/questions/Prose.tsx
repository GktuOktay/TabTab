import { Fragment, type ReactNode } from 'react'

const isSpace = (c: string | undefined): boolean => c === undefined || c === ' ' || c === '\t' || c === '\n'

/**
 * Satır içi işaretler: **kalın**, `kod`, *eğik*. Elle taranır (regex yok): her başlangıç en çok bir sonraki işarete kadar bakar.
 * Kapanmayan işaret düz metin kalır. HTML yorumlanmaz; her şey React metni olarak çizilir.
 */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = []
  let plain = ''
  const flush = () => {
    if (plain) out.push(<Fragment key={out.length}>{plain}</Fragment>)
    plain = ''
  }
  let i = 0
  while (i < text.length) {
    const c = text[i]
    if (c === '*' && text[i + 1] === '*') {
      const k = text.indexOf('*', i + 2)
      if (k > i + 2 && text[k + 1] === '*') {
        flush()
        out.push(<strong key={out.length}>{text.slice(i + 2, k)}</strong>)
        i = k + 2
      } else {
        plain += '**'
        i += 2
      }
    } else if (c === '`') {
      const k = text.indexOf('`', i + 1)
      if (k > i + 1) {
        flush()
        out.push(<code key={out.length}>{text.slice(i + 1, k)}</code>)
        i = k + 1
      } else {
        plain += c
        i++
      }
    } else if (c === '*' && !isSpace(text[i + 1])) {
      const k = text.indexOf('*', i + 1)
      if (k > i + 1 && !isSpace(text[k - 1]) && text[k + 1] !== '*') {
        flush()
        out.push(<em key={out.length}>{text.slice(i + 1, k)}</em>)
        i = k + 1
      } else {
        plain += c
        i++
      }
    } else {
      plain += c
      i++
    }
  }
  flush()
  return out
}

/** Tablo satırını hücrelere böler: baştaki/sondaki çubuk atılır, `\|` hücre içinde çubuk olur. */
function splitRow(line: string): string[] {
  let t = line.trim()
  if (t.startsWith('|')) t = t.slice(1)
  const cells: string[] = []
  let cur = ''
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (c === '\\' && t[i + 1] === '|') {
      cur += '|'
      i++
    } else if (c === '|') {
      cells.push(cur.trim())
      cur = ''
    } else cur += c
  }
  if (cur.trim() !== '') cells.push(cur.trim())
  return cells
}

/** `---`, `:--`, `--:`, `:-:` biçiminde bir ayraç hücresi. */
function isSepCell(cell: string): boolean {
  let s = cell.trim()
  if (s.startsWith(':')) s = s.slice(1)
  if (s.endsWith(':')) s = s.slice(0, -1)
  if (s === '') return false
  for (const ch of s) if (ch !== '-') return false
  return true
}

/** `i` satırı başlık, `i+1` ayraç satırı ve sütun sayıları eşitse tablo başlangıcıdır. */
function tableAt(lines: string[], i: number): boolean {
  const head = lines[i]
  const sep = lines[i + 1]
  if (head === undefined || sep === undefined || !head.includes('|') || !sep.includes('|')) return false
  const h = splitRow(head)
  const s = splitRow(sep)
  return h.length > 0 && h.length === s.length && s.every(isSepCell)
}

const ORDERED = /^(\d{1,9})([.)])\s/
const BULLET = /^[-*]\s/

export function Prose({ text, hideCode = false }: { text: string; hideCode?: boolean }) {
  const lines = text.split('\n')
  const out: ReactNode[] = []
  let i = 0
  let k = 0
  while (i < lines.length) {
    const line = lines[i]
    if (line.startsWith('```')) {
      const buf: string[] = []
      i++
      while (i < lines.length && !lines[i].startsWith('```')) buf.push(lines[i++])
      i++
      if (!hideCode)
        out.push(
          <pre key={k++} className="qa-code">
            <code>{buf.join('\n')}</code>
          </pre>,
        )
    } else if (/^#{2,3}\s/.test(line)) {
      const level = line.startsWith('###') ? 4 : 3
      const Tag = level === 3 ? 'h3' : 'h4'
      out.push(
        <Tag key={k++} className="qa-h">
          {inline(line.replace(/^#{2,3}\s/, ''))}
        </Tag>,
      )
      i++
    } else if (BULLET.test(line)) {
      const items: string[] = []
      while (i < lines.length && BULLET.test(lines[i])) items.push(lines[i++].replace(BULLET, ''))
      out.push(
        <ul key={k++}>
          {items.map((t, j) => (
            <li key={j}>{inline(t)}</li>
          ))}
        </ul>,
      )
    } else if (ORDERED.test(line)) {
      const m = ORDERED.exec(line)!
      const start = Number(m[1])
      const delim = m[2]
      const items: string[] = []
      for (let mm = ORDERED.exec(lines[i] ?? ''); i < lines.length && mm && mm[2] === delim; mm = ORDERED.exec(lines[i] ?? '')) items.push(lines[i++].replace(ORDERED, ''))
      out.push(
        <ol key={k++} {...(start !== 1 ? { start } : {})}>
          {items.map((t, j) => (
            <li key={j}>{inline(t)}</li>
          ))}
        </ol>,
      )
    } else if (tableAt(lines, i)) {
      const head = splitRow(line)
      const rows: string[][] = []
      i += 2
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        const cells = splitRow(lines[i++])
        rows.push(head.map((_, c) => cells[c] ?? ''))
      }
      out.push(
        <div key={k++} className="qa-table" role="region" aria-label="Tablo" tabIndex={0}>
          <table>
            <thead>
              <tr>
                {head.map((c, n) => (
                  <th key={n} scope="col">
                    {inline(c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, n) => (
                <tr key={n}>
                  {r.map((c, m) => (
                    <td key={m}>{inline(c)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
    } else if (!line.trim()) {
      i++
    } else {
      const buf: string[] = []
      while (i < lines.length && lines[i].trim() && !/^(```|#{2,3}\s|[-*]\s)/.test(lines[i]) && !/^1[.)]\s/.test(lines[i]) && !(buf.length > 0 && tableAt(lines, i))) buf.push(lines[i++])
      out.push(<p key={k++}>{inline(buf.join(' '))}</p>)
    }
  }
  return <div className="qa-prose">{out}</div>
}

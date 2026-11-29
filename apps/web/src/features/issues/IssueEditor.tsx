import { mdToHtml } from './issueMd'

/** Açıklama: salt okunur markdown gösterimi. */
export function IssueEditor({ value }: { value: string }) {
  return value.trim()
    ? <div className="is-editor"><div className="is-md" role="document" aria-label="Açıklama" dangerouslySetInnerHTML={{ __html: mdToHtml(value) }} /></div>
    : <p className="subtle">Açıklama yok.</p>
}

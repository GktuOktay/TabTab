import { Eye } from 'lucide-react'

export interface CustomerViewToggleProps {
  checked: boolean
  onChange: (checked: boolean) => void
}

/** Müşteri görünümü anahtarı (sol menü altı). Açıkken yalnız müşteriye açık kayıtlar gösterilmelidir. */
export function CustomerViewToggle({ checked, onChange }: CustomerViewToggleProps) {
  return (
    <label className="cvt" title="Müşteri görünümü">
      <Eye className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
      <span className="txt">Müşteri görünümü</span>
      <span className="toggle sm">
        <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-label="Müşteri görünümü" />
      </span>
    </label>
  )
}

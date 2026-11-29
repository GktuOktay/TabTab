import { Eye } from 'lucide-react'
import { Toggle } from './Form'

export interface CustomerViewToggleProps {
  checked: boolean
  onChange: (checked: boolean) => void
}

/** Müşteri görünümü anahtarı (sol menü altı). Açıkken yalnız müşteriye açık kayıtlar gösterilmelidir. */
export function CustomerViewToggle({ checked, onChange }: CustomerViewToggleProps) {
  return (
    <Toggle
      className="cvt"
      size="sm"
      checked={checked}
      onChange={onChange}
      label={
        <>
          <Eye className="i" size={16} strokeWidth={1.75} aria-hidden="true" />
          <span className="txt">Müşteri görünümü</span>
        </>
      }
    />
  )
}

import type { Spec } from '@tabtab/domain'
import { Lozenge } from '../../ui'

// ADR-0009: BookStack'te imzalı/imzalanabilir görünen spec. İmza DEĞİLDİR (durum ve imza kapıları etkilenmez); yalnız bilgi rozeti.
export const externalLabel = (e: NonNullable<Spec['externalSigned']>): string => (e.status === 'signed' ? "BookStack'te imzalandı" : "BookStack'te imzalanabilirdi")

export function ExternalSignedBadge({ spec }: { spec: Pick<Spec, 'externalSigned'> }) {
  const e = spec.externalSigned
  if (!e) return null
  const when = e.at ? ` · ${e.at.slice(0, 10)}` : ''
  return (
    <Lozenge tone="def" className="sp-ext">
      <span title="İçe aktarılan bilgi: TabTab imzası değildir; imza gerekiyorsa yeniden atılır.">{externalLabel(e)}{when}</span>
    </Lozenge>
  )
}

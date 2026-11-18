import { Link } from 'react-router-dom'
import { Lock } from 'lucide-react'
import { Lozenge } from '../../ui'
import { useClaimMap } from './agentWorkHooks'
import './work.css'

/** İş satırı/ayrıntısı rozeti: iş bir ajanda kilitliyse "Kilitli: <ajan>" (sunucudaki etkin kilitten; mock modunda hiçbir şey çizmez). */
export function ClaimBadge({ issueId, link = false }: { issueId: string; link?: boolean }) {
  const claim = useClaimMap().get(issueId)
  if (!claim) return null
  const label = (
    <>
      <Lock size={12} strokeWidth={1.75} aria-hidden="true" /> {claim.agentId}
    </>
  )
  return (
    <span className="wk-claim" title={`Kilitli: ${claim.agentId} (kira ${new Date(claim.expiresAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })} dek)`} aria-label={`Kilitli: ${claim.agentId}`}>
      <Lozenge tone="prog">{link ? <Link to="/ajanlar">{label}</Link> : label}</Lozenge>
    </span>
  )
}

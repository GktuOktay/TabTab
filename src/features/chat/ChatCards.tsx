import { Link } from 'react-router-dom'
import { FileText, GitBranch, HelpCircle, ListChecks, Scale, ShieldCheck, Workflow } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Button, Lozenge, type LozengeTone } from '../../ui'
import { useStore } from '../../mocks/store'
import type { Approval, Question } from '../../mocks/types'
import { ReasonModal } from '../specs/parts'
import { QuestionForm } from './QuestionForm'

const ICON = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const

export function QuestionCard({ question }: { question: Question }) {
  return (
    <section className="cc cc-q" aria-label={`Soru ${question.key}`}>
      <header className="cc-h">
        <HelpCircle {...ICON} />
        <Link to={`/sorular/${question.id}`} className="cc-key">
          {question.key}
        </Link>
        <span className="cc-title">{question.title}</span>
      </header>
      <QuestionForm question={question} />
    </section>
  )
}

export function ApprovalCard({ approval }: { approval: Approval }) {
  const decide = useStore((s) => s.decideApproval)
  const pending = approval.status === 'pending'
  const [rejecting, setRejecting] = useState(false)
  return (
    <section className="cc cc-w" aria-label={`Onay ${approval.title}`}>
      <header className="cc-h">
        <ShieldCheck {...ICON} />
        <span className="cc-key">{approval.type}</span>
        <span className="cc-title">{approval.title}</span>
      </header>
      <p className="cc-p">{approval.action}</p>
      <p className="cc-p subtle">
        Etki: {approval.impact} · {approval.reversible ? 'Geri alınabilir' : 'Geri alınamaz'}
      </p>
      {pending ? (
        <div className="qf-actions">
          {approval.type === 'imza' && approval.specId ? (
            <Link className="btn sm warn" to={`/specler/${approval.specId}`}>
              Spec'te imzala
            </Link>
          ) : (
            <Button size="sm" variant="primary" onClick={() => decide(approval.id, 'approved')}>
              Onayla
            </Button>
          )}
          <Button size="sm" variant="subtle" onClick={() => setRejecting(true)}>
            Reddet
          </Button>
        </div>
      ) : (
        <Lozenge tone={approval.status === 'approved' ? 'done' : 'err'}>{approval.status === 'approved' ? 'Onaylandı' : 'Reddedildi'}</Lozenge>
      )}
      <ReasonModal open={rejecting} onClose={() => setRejecting(false)} title={`Reddet: ${approval.title}`} label="Not (gerekçe)" help="Ajan bu notu görür." confirmLabel="Reddet" tone="danger" onSubmit={(note) => decide(approval.id, 'rejected', note)} />
    </section>
  )
}

export interface Preview {
  key: string
  title: string
  kind: 'soru' | 'spec' | 'karar' | 'iş' | 'belge' | 'diyagram'
  status: string
  tone: LozengeTone
  to: string
}

const KIND_ICON: Record<Preview['kind'], ReactNode> = {
  soru: <HelpCircle {...ICON} />,
  spec: <FileText {...ICON} />,
  karar: <Scale {...ICON} />,
  iş: <ListChecks {...ICON} />,
  belge: <FileText {...ICON} />,
  diyagram: <Workflow {...ICON} />,
}

export function LinkPreview({ p }: { p: Preview }) {
  return (
    <Link to={p.to} className="cc-link">
      {KIND_ICON[p.kind]}
      <span className="cc-key">{p.key}</span>
      <span className="cc-title">{p.title}</span>
      <Lozenge tone={p.tone}>{p.status}</Lozenge>
    </Link>
  )
}

export function DiagramPreview({ diagramId }: { diagramId: string }) {
  const d = useStore((s) => s.diagrams.find((x) => x.id === diagramId))
  if (!d) return null
  return (
    <Link to={`/mimari?d=${d.id}&p=${d.projectId}`} className="cc cc-d" aria-label={`Diyagram ${d.title}`}>
      <header className="cc-h">
        <GitBranch {...ICON} />
        <span className="cc-title">{d.title}</span>
        <span className="subtle">{d.nodes.length} düğüm</span>
      </header>
      <div className="cc-d-row" aria-hidden="true">
        {d.nodes.slice(0, 5).map((n) => (
          <span key={n.id} className={`cc-d-node s-${n.status ?? 'todo'}`}>
            {n.label}
          </span>
        ))}
      </div>
    </Link>
  )
}

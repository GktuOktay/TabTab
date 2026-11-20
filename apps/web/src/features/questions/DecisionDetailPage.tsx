import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { CheckCircle2, Lock } from 'lucide-react'
import { Button, DetailLayout, Input, Lozenge, Modal, Radio, Textarea } from '../../ui'
import { useActions, useCustomerView, useDecision, useQuestion, useQuestions, useRefs, useSpecs } from '../../data'
import { DATA_SOURCE } from '../../repo'
import type { Decision } from '@tabtab/domain'
import { fullDate } from '../../mocks/format'
import { useScopedTo } from '../../mocks/scope'
import { isVisible } from '../../mocks/selectors'
import { useCarrySearch, usePhaseName, useProjectOf } from './hooks'
import { useRecordNav } from './rows'
import { DECISION_KIND, DECISION_STATUS } from './labels'
import { CauseChain, CommentList, NotFound, ProjectLine, RecordNavButtons } from './Panels'
import { Prose } from './Prose'
import './questions.css'

function totals(d: Decision): Record<string, number> {
  const t: Record<string, number> = {}
  for (const o of d.options) t[o.id] = (d.scores[o.id] ?? []).reduce((a, b) => a + b, 0)
  return t
}

function CriteriaTable({ d }: { d: Decision }) {
  if (!d.criteria.length) return <p className="qa-muted">Bu karar için ölçüt tanımlanmadı.</p>
  const sum = totals(d)
  return (
    <div className="qa-tablewrap">
      <table>
        <caption className="sr-only">Seçeneklerin ölçütlere göre puanı (1-5)</caption>
        <thead>
          <tr>
            <th scope="col">Neye göre</th>
            {d.options.map((o) => (
              <th key={o.id} scope="col" className={o.id === d.chosenOptionId ? 'qa-chosen' : undefined}>
                {o.label}
                {o.id === d.chosenOptionId && <span className="sr-only"> (seçilen)</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {d.criteria.map((c, i) => (
            <tr key={c}>
              <th scope="row">{c}</th>
              {d.options.map((o) => (
                <td key={o.id} className={o.id === d.chosenOptionId ? 'qa-chosen' : undefined}>
                  <span className="qa-score" aria-label={`${d.scores[o.id]?.[i] ?? 0} / 5`}>
                    {d.scores[o.id]?.[i] ?? '—'}
                  </span>
                </td>
              ))}
            </tr>
          ))}
          <tr>
            <th scope="row">Toplam</th>
            {d.options.map((o) => (
              <td key={o.id} className={o.id === d.chosenOptionId ? 'qa-chosen' : undefined}>
                <strong>{sum[o.id]}</strong>
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  )
}

function bestOption(d: Decision): string {
  if (d.chosenOptionId) return d.chosenOptionId
  const sum = totals(d)
  return [...d.options].sort((a, b) => sum[b.id] - sum[a.id])[0]?.id ?? ''
}

function DecisionPanel({ d }: { d: Decision }) {
  const scopedTo = useScopedTo()
  const navigate = useNavigate()
  const { acceptDecision, supersedeDecision, createSpecFromDecision } = useActions()
  const [busy, setBusy] = useState(false)
  const [signErr, setSignErr] = useState('')
  const st = DECISION_STATUS[d.status]
  const [choice, setChoice] = useState(bestOption(d))
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [reason, setReason] = useState('')
  const [err, setErr] = useState('')
  const chosen = d.options.find((o) => o.id === d.chosenOptionId)

  const submitSupersede = async () => {
    if (!title.trim()) return setErr('Yeni kararın başlığını yazın.')
    setBusy(true)
    const r = await supersedeDecision(d.id, { title, reason })
    setBusy(false)
    if (!r.ok) return setErr(r.reason)
    setOpen(false)
    navigate(scopedTo(`/kararlar/${r.data.id}`))
  }
  const makeSpec = async () => {
    setBusy(true)
    const r = await createSpecFromDecision(d.id)
    setBusy(false)
    if (r.ok) navigate(scopedTo(`/specler/${r.data.id}`))
  }
  const accept = async () => {
    setBusy(true)
    setSignErr('')
    const r = await acceptDecision(d.id, choice)
    setBusy(false)
    if (!r.ok) setSignErr(r.reason)
  }

  return (
    <div className="qa-panel">
      <div className="qa-panel-head">
        <h3>Karar durumu</h3>
        <Lozenge tone={st.tone}>{st.label}</Lozenge>
      </div>
      {d.status === 'proposed' && (
        <>
          <fieldset className="qa-opts">
            <legend className="qa-legend">Kabul edilecek seçenek</legend>
            {d.options.map((o) => (
              <div key={o.id} className={choice === o.id ? 'qa-opt sel' : 'qa-opt'}>
                <Radio name={`d-${d.id}`} value={o.id} checked={choice === o.id} onChange={() => setChoice(o.id)} label={o.label} />
                <div className="qa-opt-notes">
                  <span>{o.summary}</span>
                </div>
              </div>
            ))}
          </fieldset>
          <Button variant="primary" disabled={!choice} loading={busy} onClick={() => void accept()}>
            Kabul et
          </Button>
          {signErr && <p className="qa-error" role="alert">{signErr}</p>}
        </>
      )}
      {d.status === 'accepted' && (
        <div className="qa-band" role="status">
          <CheckCircle2 size={16} strokeWidth={1.75} aria-hidden="true" />
          <div>
            <strong>Kabul edildi</strong>
            {chosen ? ` · ${chosen.label}` : ''} · {fullDate(d.updatedAt)}
          </div>
        </div>
      )}
      {d.status === 'accepted' && (
        <Button loading={busy} onClick={() => void makeSpec()}>Spec taslağı aç</Button>
      )}
      {d.status === 'superseded' && (
        <div className="qa-locked">
          <Lock size={14} strokeWidth={1.75} aria-hidden="true" /> Yerini aldı. {d.supersededBy && <Link to={scopedTo(`/kararlar/${d.supersededBy}`)}>Yeni karara git</Link>}
        </div>
      )}
      {d.status !== 'superseded' && <Button onClick={() => setOpen(true)}>Yerini al</Button>}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={`${d.key} yerine yeni karar`}
        size="sm"
        footer={
          <>
            <Button variant="subtle" onClick={() => setOpen(false)}>
              Vazgeç
            </Button>
            <Button variant="primary" loading={busy} onClick={() => void submitSupersede()}>
              Yeni karar öner
            </Button>
          </>
        }
      >
        <p className="qa-muted">Eski karar silinmez; "yerini aldı" olarak işaretlenir ve yeni karara bağlanır.</p>
        <Input label="Yeni kararın başlığı" required value={title} onChange={(e) => setTitle(e.target.value)} error={err || undefined} />
        <Textarea label="Neden değişiyor?" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Modal>
    </div>
  )
}

/** Spec bağı: karar doğrudan bağlıysa ya da kaynak sorunun doğurduğu spec. mock: tüm spec/sorulardan; http: bağ kimlikleri `GET /refs` ile çözülür. */
function useMockDecisionSpecIds(d: Decision | undefined): string[] {
  const specs = useSpecs().data
  const questions = useQuestions().data
  if (!d) return []
  const src = questions.find((q) => q.id === d.sourceQuestionId)
  return specs.filter((s) => s.links.from.includes(d.id) || d.links.to.includes(s.id) || (src?.links.to.includes(s.id) ?? false)).map((s) => s.id)
}
function useHttpDecisionSpecIds(d: Decision | undefined): string[] {
  const src = useQuestion(d?.sourceQuestionId ?? undefined).data
  const cand = useMemo(() => [...(d?.links.to ?? []), ...(src?.links.to ?? [])], [d, src])
  const refs = useRefs(cand).data
  return useMemo(() => refs.filter((r) => r.kind === 'spec').map((r) => r.id), [refs])
}
const useDecisionSpecIds: (d: Decision | undefined) => string[] = DATA_SOURCE === 'http' ? useHttpDecisionSpecIds : useMockDecisionSpecIds

export function DecisionDetailPage() {
  const { id } = useParams()
  const search = useCarrySearch()
  const { data: d, status } = useDecision(id)
  const project = useProjectOf(d?.projectId)
  const nav = useRecordNav('decisions', id)
  const specIds = useDecisionSpecIds(d)
  const customerView = useCustomerView()
  const { addDecisionComment } = useActions()
  const phase = usePhaseName(d?.phaseId ?? null, d?.projectId)
  const back = `/kararlar${search}`
  if (status === 'loading') return <p role="status" className="subtle">Yükleniyor…</p>
  if (!d || !isVisible(d, { customerView })) return <NotFound what="Karar" back={back} />
  const st = DECISION_STATUS[d.status]
  const from = [...new Set([...d.links.from, ...(d.sourceQuestionId ? [d.sourceQuestionId] : [])])]
  const to = [...new Set([...d.links.to, ...(d.supersededBy ? [d.supersededBy] : []), ...specIds])]
  return (
    <>
      <ProjectLine project={project} />
      <DetailLayout
        header={{
          crumbs: [{ label: 'Kararlar', to: back }, ...(project ? [{ label: project.title, to: `/projeler/${project.id}` }] : []), { label: d.key }],
          actions: <RecordNavButtons {...nav} noun="karar" to={(i) => `/kararlar/${i}${search}`} />,
          title: d.title,
          meta: (
            <>
              <Lozenge tone={st.tone}>{st.label}</Lozenge>
              {!customerView && <Lozenge>{DECISION_KIND[d.kind]}</Lozenge>}
            </>
          ),
          description: `${d.key}${phase ? ` · ${phase}` : ''} · ${fullDate(d.createdAt)}`,
        }}
        actions={customerView ? undefined : <DecisionPanel key={`${d.id}-${d.status}`} d={d} />}
        links={<CauseChain from={from} to={to} />}
        comments={<CommentList comments={d.comments} readOnly={customerView} onAdd={(t) => addDecisionComment(d.id, t).then((r) => r.ok)} />}
      >
        <h3 className="qa-h">Bağlam</h3>
        <Prose text={d.context} hideCode={customerView} />
        <h3 className="qa-h">Seçenekler</h3>
        <ul className="qa-optlist">
          {d.options.map((o) => (
            <li key={o.id} className={o.id === d.chosenOptionId ? 'chosen' : undefined}>
              <strong>{o.label}</strong>
              {o.id === d.chosenOptionId && <Lozenge tone="done">Seçilen</Lozenge>}
              <div className="qa-muted">{o.summary}</div>
            </li>
          ))}
        </ul>
        {!customerView && (
          <>
            <h3 className="qa-h">Ölçütler: neye göre</h3>
            <CriteriaTable d={d} />
          </>
        )}
        <h3 className="qa-h">Gerekçe</h3>
        <Prose text={d.rationale || 'Gerekçe henüz yazılmadı.'} />
        <h3 className="qa-h">Sonuçlar</h3>
        <Prose text={d.consequences || 'Sonuç henüz yazılmadı.'} />
      </DetailLayout>
    </>
  )
}

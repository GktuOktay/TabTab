import { PenpotLinks } from '../penpot/PenpotLinks'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, CheckCircle2, Lock, MessageCircleQuestion, Star } from 'lucide-react'
import { Button, DetailLayout, Lozenge, Radio, Textarea, Toggle } from '../../ui'
import { useActions, useCustomerView, useQuestion } from '../../data'
import type { Question } from '@tabtab/domain'
import { usePreferences } from '../../app/preferences'
import { fullDate, timeOfDay } from '../../mocks/format'
import { useScopedTo } from '../../mocks/scope'
import { isVisible } from '../../mocks/selectors'
import { useCarrySearch, usePhaseName, useProjectOf, useRoundQuestions } from './hooks'
import { useRecordNav } from './rows'
import { keyNumber, QUESTION_STATUS, TEAM_LABEL } from './labels'
import { CauseChain, CommentList, NotFound, ProjectLine, RecordNavButtons } from './Panels'
import { ChatWithClaudeButton, RecordChatSection } from '../chatdock/RecordChat'
import { Prose } from './Prose'
import { ghostOf } from './recommend'
import { TypedForm } from './TypedForm'
import { AnswerValue, ChangeReports, OptionDiagramLink } from './typed'
import { isTyped } from './answerInput'
import './questions.css'

const NONE = 'none'
const CLARIFY = 'clarify'
const ANSWER_DELAY_MS = 400

function OptionsTable({ q }: { q: Question }) {
  return (
    <div className="qa-tablewrap">
      <table>
        <caption className="sr-only">Seçeneklerin artıları ve eksileri</caption>
        <thead>
          <tr>
            <th scope="col">Seçenek</th>
            <th scope="col">Artı</th>
            <th scope="col">Eksi</th>
          </tr>
        </thead>
        <tbody>
          {q.options.map((o) => (
            <tr key={o.id}>
              <th scope="row">
                {o.label} {q.recommendedOptionId === o.id && <Lozenge tone="done">Önerilen</Lozenge>}
                <OptionDiagramLink o={o} />
              </th>
              <td className="qa-pro">{o.pros}</td>
              <td className="qa-con">{o.cons}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Soru -> seçenekler akışı; tablonun görsel özeti (ekran okuyucudan gizli). */
function FlowDiagram({ q }: { q: Question }) {
  return (
    <div className="qa-flow" aria-hidden="true">
      <div className="qa-flow-q">{q.key}</div>
      <div className="qa-flow-arrow" />
      <div className="qa-flow-opts">
        {q.options.map((o) => (
          <div key={o.id} className={q.recommendedOptionId === o.id ? 'qa-flow-opt rec' : 'qa-flow-opt'}>
            {o.label}
          </div>
        ))}
        <div className="qa-flow-opt none">Hiçbiri, şöyle olsun</div>
      </div>
    </div>
  )
}

function AnswerBand({ q }: { q: Question }) {
  const a = q.answer
  if (!a) return null
  return (
    <div className="qa-band" role="status">
      <CheckCircle2 size={16} strokeWidth={1.75} aria-hidden="true" />
      <div>
        <strong>Cevaplandı</strong> · <AnswerValue q={q} /> · {fullDate(a.at)} {timeOfDay(a.at)}
        {a.custom && !a.value && <div className="qa-band-sub">{a.custom}</div>}
        {a.comment && <div className="qa-band-sub">Yorum: {a.comment}</div>}
      </div>
    </div>
  )
}

function RoundProgress({ q }: { q: Question }) {
  const search = useCarrySearch()
  const all = useRoundQuestions(q.roundId ?? undefined)
  const customerView = useCustomerView()
  const round = useMemo(
    () =>
      q.roundId ? all.filter((x) => x.roundId === q.roundId && x.projectId === q.projectId && (!customerView || x.visibility === 'customer')).sort((a, b) => keyNumber(a.key) - keyNumber(b.key)) : [],
    [all, q.roundId, q.projectId, customerView],
  )
  if (round.length < 2) return null
  const idx = round.findIndex((x) => x.id === q.id)
  const prev = round[idx - 1]
  const next = round[idx + 1]
  const answered = round.filter((x) => x.status !== 'open' && x.status !== 'clarification_requested').length
  const to = (x: Question) => `/sorular/${x.id}${search}`
  return (
    <div className="qa-round" aria-label="Soru turu ilerlemesi">
      <div className="qa-round-head">
        <span>
          Soru turu{' '}
          <strong>
            {idx + 1}/{round.length}
          </strong>
        </span>
        <span className="qa-muted">{answered} cevaplandı</span>
      </div>
      <progress max={round.length} value={answered} aria-label={`${answered} / ${round.length} cevaplandı`} />
      <Link className="qa-muted" to={`/sorular/tur/${encodeURIComponent(q.roundId ?? '')}${search}`}>
        Turdaki tüm soruları birlikte yanıtla
      </Link>
      <div className="qa-round-nav">
        {prev ? (
          <Link className="btn subtle sm" to={to(prev)} rel="prev">
            <ArrowLeft size={14} strokeWidth={1.75} aria-hidden="true" /> Önceki
          </Link>
        ) : (
          <span />
        )}
        {next && (
          <Link className="btn subtle sm" to={to(next)} rel="next">
            Sonraki <ArrowRight size={14} strokeWidth={1.75} aria-hidden="true" />
          </Link>
        )}
      </div>
    </div>
  )
}

function AnswerPanel({ q }: { q: Question }) {
  const scopedTo = useScopedTo()
  const { answerQuestion, requestClarification, convertQuestionToDecision } = useActions()
  const navigate = useNavigate()
  const waitingAgent = q.status === 'clarification_requested'
  const locked = q.status !== 'open' && !waitingAgent
  const [choice, setChoice] = useState<string>(q.recommendedOptionId ?? '')
  const [custom, setCustom] = useState('')
  const [comment, setComment] = useState('')
  const [error, setError] = useState('')
  const tabOn = usePreferences((p) => p.tab.enabled)
  const ghost = tabOn && !waitingAgent && choice !== CLARIFY && choice !== NONE ? ghostOf(q) : null
  const [busy, setBusy] = useState(false)
  /** null = otomatik (soru işareti varsa netleştirme); false = CEO "cevap olarak gönder" dedi. */
  const [override, setOverride] = useState<boolean | null>(null)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  // Şıksız serbest metinde '?' = netleştirme isteği (spec-0005). Şık seçiliyse hiç sezilmez.
  const free = choice === NONE ? custom : choice === '' ? comment : ''
  const detected = (choice === NONE || choice === '') && free.includes('?')
  const asClarification = choice === CLARIFY || (detected && override !== false)

  const submit = () => {
    if (asClarification) {
      const text = [custom.trim(), comment.trim()].filter(Boolean).join('\n\n') || (choice === '' ? comment.trim() : '')
      if (!text) return setError('Neyi netleştirmemizi istediğinizi yazın.')
      setError('')
      setBusy(true)
      timer.current = window.setTimeout(() => {
        void requestClarification(q.id, text).then((r) => {
          setBusy(false)
          if (r.ok) {
            setCustom('')
            setComment('')
            setOverride(null)
            if (choice === CLARIFY) setChoice(q.recommendedOptionId ?? '')
          }
        })
      }, ANSWER_DELAY_MS)
      return
    }
    if (!choice) return setError('Bir şık seçin, "Hiçbiri, şöyle olsun" deyin ya da netleştirme isteyin.')
    if (choice === NONE && !custom.trim()) return setError('Nasıl olmasını istediğinizi yazın.')
    setError('')
    setBusy(true)
    timer.current = window.setTimeout(() => {
      void answerQuestion(q.id, {
        optionId: choice === NONE ? null : choice,
        custom: choice === NONE ? custom.trim() : undefined,
        comment: comment.trim(),
      }).then(() => setBusy(false))
    }, ANSWER_DELAY_MS)
  }

  const convert = async () => {
    const r = await convertQuestionToDecision(q.id)
    if (r.ok) navigate(scopedTo(`/kararlar/${r.data.id}`))
  }

  return (
    <div className="qa-panel">
      <div className="qa-panel-head">
        <h3>Cevabınız</h3>
        <Lozenge tone={QUESTION_STATUS[q.status].tone}>{QUESTION_STATUS[q.status].label}</Lozenge>
      </div>
      <RoundProgress q={q} />
      {waitingAgent && (
        <div className="qa-band" role="status">
          <MessageCircleQuestion size={16} strokeWidth={1.75} aria-hidden="true" />
          <div>
            <strong>Netleştirme istediniz</strong>
            <div className="qa-band-sub">Ajanın yanıtı bekleniyor; yanıt gelince bildirim alırsınız. İsterseniz yine de cevaplayabilirsiniz.</div>
          </div>
        </div>
      )}
      {locked ? (
        <>
          <div className="qa-locked">
            <Lock size={14} strokeWidth={1.75} aria-hidden="true" /> {q.status === 'withdrawn' ? 'Soru geri çekildi, panel kilitli.' : 'Cevap verildi, panel kilitli.'}
          </div>
          {q.status !== 'withdrawn' && <AnswerBand q={q} />}
          {q.status !== 'withdrawn' && <ChangeReports q={q} />}
          {q.status === 'answered' && (
            <Button variant="primary" onClick={() => void convert()}>
              Karara dönüştür
            </Button>
          )}
          {q.status === 'decided' && q.decisionId && (
            <Link className="btn" to={scopedTo(`/kararlar/${q.decisionId}`)}>
              Kararı aç
            </Link>
          )}
        </>
      ) : isTyped(q) ? (
        <TypedForm key={q.id} q={q} waitingAgent={waitingAgent} />
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
          noValidate
        >
          <fieldset className="qa-opts" disabled={busy}>
            <legend className="sr-only">Seçenekler</legend>
            {q.options.map((o) => (
              <div key={o.id} className={choice === o.id ? 'qa-opt sel' : 'qa-opt'}>
                <Radio
                  name={`q-${q.id}`}
                  value={o.id}
                  checked={choice === o.id}
                  onChange={() => setChoice(o.id)}
                  label={
                    <span>
                      {o.label}
                      {q.recommendedOptionId === o.id && (
                        <span className="qa-rec">
                          <Star size={12} strokeWidth={1.75} aria-hidden="true" /> Önerilen
                        </span>
                      )}
                    </span>
                  }
                />
                <div className="qa-opt-notes">
                  <span className="qa-pro">+ {o.pros}</span>
                  <span className="qa-con">− {o.cons}</span>
                </div>
                <OptionDiagramLink o={o} />
              </div>
            ))}
            <div className={choice === NONE ? 'qa-opt sel' : 'qa-opt'}>
              <Radio name={`q-${q.id}`} value={NONE} checked={choice === NONE} onChange={() => setChoice(NONE)} label="Hiçbiri, şöyle olsun" />
              {choice === NONE && <Textarea aria-label="Nasıl olsun?" placeholder="Nasıl olmasını istiyorsunuz?" rows={3} value={custom} onChange={(e) => setCustom(e.target.value)} />}
            </div>
            <div className={choice === CLARIFY ? 'qa-opt sel' : 'qa-opt'}>
              <Radio name={`q-${q.id}`} value={CLARIFY} checked={choice === CLARIFY} onChange={() => setChoice(CLARIFY)} label="Netleştirme istiyorum" />
              {choice === CLARIFY && <Textarea aria-label="Neyi netleştirelim?" placeholder="Neyi netleştirmemizi istiyorsunuz?" rows={3} value={custom} onChange={(e) => setCustom(e.target.value)} />}
            </div>
          </fieldset>
          <Textarea
            label="Yorum (isteğe bağlı)"
            help="Şıkla birlikte kaydedilir."
            rows={3}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            disabled={busy}
            ghost={ghost?.text}
            onAcceptGhost={(t) => {
              if (!ghost) return
              setChoice(ghost.optionId)
              setComment(t)
            }}
          />
          {detected && (
            <div className="qa-clarify-note" role="status">
              <span>{asClarification ? 'Netleştirme isteği olarak gönderilecek' : 'Cevap olarak gönderilecek'}</span>
              <Toggle size="sm" label="Netleştirme isteği olarak gönder" checked={asClarification} onChange={(v) => setOverride(v)} disabled={busy} />
            </div>
          )}
          {error && (
            <p className="qa-error" role="alert">
              {error}
            </p>
          )}
          <Button variant="primary" type="submit" loading={busy} className="qa-submit">
            {asClarification ? 'Netleştirme iste' : 'Cevapla'}
          </Button>
        </form>
      )}
    </div>
  )
}

export function QuestionDetailPage() {
  const { id } = useParams()
  const search = useCarrySearch()
  const { data: q, status } = useQuestion(id)
  const project = useProjectOf(q?.projectId)
  const nav = useRecordNav('questions', id)
  const customerView = useCustomerView()
  const { addQuestionComment } = useActions()
  const phase = usePhaseName(q?.phaseId ?? null, q?.projectId)
  const back = `/sorular${search}`
  if (status === 'loading') return <p role="status" className="subtle">Yükleniyor…</p>
  if (!q || !isVisible(q, { customerView })) return <NotFound what="Soru" back={back} />
  const st = QUESTION_STATUS[q.status]
  const links = {
    from: q.links.from,
    to: [...q.links.to, ...(q.decisionId && !q.links.to.includes(q.decisionId) ? [q.decisionId] : [])],
  }
  return (
    <>
      <ProjectLine project={project} />
      <DetailLayout
        header={{
          crumbs: [{ label: 'Sorular', to: back }, ...(project ? [{ label: project.title, to: `/projeler/${project.id}` }] : []), { label: q.key }],
          actions: (
            <>
              {!customerView && <ChatWithClaudeButton recordType="question" recordId={q.id} />}
              <RecordNavButtons {...nav} noun="soru" to={(i) => `/sorular/${i}${search}`} />
            </>
          ),
          title: q.title,
          meta: (
            <>
              <Lozenge tone={st.tone}>{st.label}</Lozenge>
              {!customerView && <Lozenge>{q.visibility === 'customer' ? 'Müşteriye açık' : 'İç'}</Lozenge>}
            </>
          ),
          description: `${q.key} · ${customerView ? TEAM_LABEL : q.askedBy}${phase ? ` · ${phase}` : ''} · ${fullDate(q.createdAt)}`,
        }}
        actions={customerView ? undefined : <AnswerPanel key={q.id} q={q} />}
        links={<CauseChain from={links.from} to={links.to} />}
        comments={<CommentList comments={q.comments} onAdd={(t) => addQuestionComment(q.id, t).then((r) => r.ok)} />}
      >
        <Prose text={q.body} hideCode={customerView} />
        {q.options.length > 0 && (
          <>
            <h3 className="qa-h">Seçenekler: artılar ve eksiler</h3>
            <OptionsTable q={q} />
          </>
        )}
        <PenpotLinks recordType="question" recordId={q.id} hidden={customerView} options={q.options.map((o) => ({ id: o.id, label: o.label }))} />
        {!isTyped(q) && <FlowDiagram q={q} />}
        {!customerView && <RecordChatSection recordType="question" recordId={q.id} />}
      </DetailLayout>
    </>
  )
}

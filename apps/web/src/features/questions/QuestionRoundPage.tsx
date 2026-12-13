import { ArchiveBanner } from '../dashboard/archiveGuard'
import { useArchivedGuard } from '../dashboard/archiveGuardState'
import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { CheckCircle2 } from 'lucide-react'
import { Button, Lozenge, PageHeader, buttonClass } from '../../ui'
import { useActions, useCustomerView } from '../../data'
import { usePreferences } from '../../app/preferences'
import type { Question } from '@tabtab/domain'
import { isVisible } from '../../mocks/selectors'
import { useCarrySearch, useRoundQuestions } from './hooks'
import { keyNumber, QUESTION_STATUS } from './labels'
import { NotFound } from './Panels'
import { Prose } from './Prose'
import { AnswerInputs, AnswerValue, ChangeReports } from './typed'
import { hasInput, initialState, isReady, isTyped, NONE, stateError, toDraft, type InputState } from './answerInput'
import './questions.css'

// WP-12 (F-62): soru turu. Ajanın birlikte gönderdiği ilişkili sorular tek akışta; ilerleme çubuğu, yarım kalan tur taslakla saklanır
// ve kaldığı yerden sürer. Her soru kendi cevap girdisini taşır; "Hazır olanları gönder" geçerli cevapları sırayla yollar.

const openish = (q: Question) => q.status === 'open' || q.status === 'clarification_requested'

export function QuestionRoundPage() {
  const { roundId } = useParams()
  const search = useCarrySearch()
  const customerView = useCustomerView()
  const all = useRoundQuestions(roundId)
  const { answerQuestion, answerTyped, saveQuestionDraft } = useActions()
  const tabOn = usePreferences((p) => p.tab.enabled)
  const round = useMemo(() => all.filter((x) => x.roundId === roundId && isVisible(x, { customerView })).sort((a, b) => keyNumber(a.key) - keyNumber(b.key)), [all, roundId, customerView])
  const [states, setStates] = useState<Record<string, InputState>>({})
  const [shownErr, setShownErr] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const guard = useArchivedGuard(round[0]?.projectId)
  if (round.length === 0) return <NotFound what="Soru turu" back={`/sorular${search}`} />

  const stateOf = (q: Question): InputState => states[q.id] ?? initialState(q)
  const patch = (q: Question, p: Partial<InputState>) => {
    setStates((s) => ({ ...s, [q.id]: { ...(s[q.id] ?? initialState(q)), ...p } }))
    setShownErr((e) => ({ ...e, [q.id]: '' }))
    setNote('')
  }
  const open = round.filter(openish)
  const done = round.filter((q) => !openish(q) && q.status !== 'withdrawn').length
  const ready = open.filter((q) => isReady(q, stateOf(q)))
  const title = round[0]?.roundTitle || 'Soru turu'

  const saveAll = async () => {
    setBusy(true)
    let n = 0
    for (const q of open) {
      const s = stateOf(q)
      if (!hasInput(q, s) && !q.draft) continue
      const r = await saveQuestionDraft(q.id, toDraft(q, s))
      if (r.ok) n++
    }
    setBusy(false)
    setNote(n ? `${n} sorunun taslağı kaydedildi; tur kaldığınız yerden sürer.` : 'Kaydedilecek bir şey yok.')
  }

  const sendReady = async () => {
    const errs: Record<string, string> = {}
    for (const q of open) {
      const s = stateOf(q)
      if (hasInput(q, s) && !isReady(q, s)) errs[q.id] = stateError(q, s)
    }
    setShownErr(errs)
    if (Object.keys(errs).length) return setNote('Eksik ya da geçersiz cevaplar var; düzeltin ya da boş bırakın.')
    setBusy(true)
    let sent = 0
    for (const q of ready) {
      const s = stateOf(q)
      const comment = s.comment.trim()
      const r = isTyped(q)
        ? await answerTyped(q.id, { value: s.typed!, ...(comment ? { comment } : {}) })
        : await answerQuestion(q.id, { optionId: s.choice === NONE ? null : s.choice, custom: s.choice === NONE ? s.custom.trim() : undefined, comment })
      if (!r.ok) break
      sent++
    }
    setBusy(false)
    setNote(sent ? `${sent} cevap gönderildi.` : 'Gönderilecek hazır cevap yok.')
  }

  return (
    <>
      <ArchiveBanner projectId={round[0]?.projectId} />
      <PageHeader title={title} meta={<Lozenge tone="q">Soru turu</Lozenge>} description={`${round.length} ilişkili soru birlikte gönderildi. Cevapladıklarınız ajana hemen iletilir; yarım bırakabilirsiniz.`} actions={<Link className={buttonClass({ variant: 'link' })} to={`/sorular${search}`}>Sorulara dön</Link>} />
      <div className="qa-round big" aria-label="Soru turu ilerlemesi">
        <div className="qa-round-head">
          <span>
            <strong>
              {done}/{round.length}
            </strong>{' '}
            cevaplandı
          </span>
          <span className="qa-muted">{ready.length} gönderime hazır</span>
        </div>
        <progress max={round.length} value={done} aria-label={`${done} / ${round.length} cevaplandı`} />
        <span className="qa-muted" role="status">
          {note}
        </span>
      </div>
      <div className="qa-round-cards">
        {round.map((q) => {
          const s = stateOf(q)
          const st = QUESTION_STATUS[q.status]
          return (
            <section key={q.id} className="qa-panel" aria-label={`${q.key} ${q.title}`}>
              <div className="qa-panel-head">
                <h3>
                  <Link to={`/sorular/${q.id}${search}`}>{q.key}</Link> · {q.title}
                </h3>
                <Lozenge tone={st.tone}>{st.label}</Lozenge>
              </div>
              {openish(q) ? (
                <>
                  <Prose text={q.body} hideCode={customerView} />
                  <AnswerInputs q={q} state={s} onChange={(p) => patch(q, p)} disabled={busy || customerView || guard.archived} tabOn={tabOn && q.status === 'open'} />
                  {shownErr[q.id] && (
                    <p className="qa-error" role="alert">
                      {shownErr[q.id]}
                    </p>
                  )}
                  {isReady(q, s) && <p className="qa-muted">Hazır</p>}
                </>
              ) : (
                <>
                  <div className="qa-band" role="status">
                    <CheckCircle2 size={16} strokeWidth={1.75} aria-hidden="true" />
                    <div>
                      <strong>Cevaplandı</strong> · <AnswerValue q={q} />
                      {q.answer?.comment && <div className="qa-band-sub">Yorum: {q.answer.comment}</div>}
                    </div>
                  </div>
                  <ChangeReports q={q} />
                </>
              )}
            </section>
          )
        })}
      </div>
      {open.length > 0 && !customerView && (
        <div className="qa-round-bar">
          <Button variant="primary" loading={busy} disabled={ready.length === 0 || guard.archived} aria-describedby={guard.bannerId} onClick={() => void sendReady()}>
            Hazır olanları gönder ({ready.length})
          </Button>
          <Button variant="subtle" disabled={busy || guard.archived} aria-describedby={guard.bannerId} onClick={() => void saveAll()}>
            Taslağı kaydet
          </Button>
        </div>
      )}
    </>
  )
}

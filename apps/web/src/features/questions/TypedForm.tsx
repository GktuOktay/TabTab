import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, Toggle, Textarea } from '../../ui'
import { useActions } from '../../data'
import { usePreferences } from '../../app/preferences'
import type { Question } from '@tabtab/domain'
import { AnswerInputs } from './typed'
import { hasInput, initialState, outgoingOf, toDraft, type InputState } from './answerInput'

/** Tipli sorunun (çoklu seçim, evet/hayır, sıralama, sayı, tarih, metin) cevap formu; detay sayfasındaki panelde. */
export function TypedForm({ q, waitingAgent }: { q: Question; waitingAgent: boolean }) {
  const { answerTyped, answerQuestion, requestClarification, saveQuestionDraft } = useActions()
  const tabOn = usePreferences((p) => p.tab.enabled)
  const [state, setState] = useState<InputState>(() => initialState(q))
  const [clarify, setClarify] = useState(false)
  const [ctext, setCtext] = useState('')
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const alive = useRef(true)
  useEffect(
    () => () => {
      alive.current = false
    },
    [],
  )
  const patch = (p: Partial<InputState>) => {
    setState((s) => ({ ...s, ...p }))
    setError('')
    setNote('')
  }

  const submit = async () => {
    if (clarify) {
      if (!ctext.trim()) return setError('Neyi netleştirmemizi istediğinizi yazın.')
      setBusy(true)
      const r = await requestClarification(q.id, ctext.trim())
      if (alive.current) {
        setBusy(false)
        if (r.ok) {
          setCtext('')
          setClarify(false)
        }
      }
      return
    }
    const o = outgoingOf(q, state)
    if ('error' in o) return setError(o.error)
    setBusy(true)
    if (o.kind === 'typed') await answerTyped(q.id, o.input)
    else await answerQuestion(q.id, o.input)
    if (alive.current) setBusy(false)
  }

  const saveDraft = async () => {
    setBusy(true)
    const r = await saveQuestionDraft(q.id, toDraft(q, state))
    if (alive.current) {
      setBusy(false)
      setNote(r.ok ? 'Taslak kaydedildi; kaldığınız yerden devam edebilirsiniz.' : '')
    }
  }

  return (
    <form
      className="qa-form"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
      noValidate
    >
      {clarify ? (
        <Textarea aria-label="Neyi netleştirelim?" placeholder="Neyi netleştirmemizi istiyorsunuz?" rows={3} value={ctext} onChange={(e) => setCtext(e.target.value)} disabled={busy} />
      ) : (
        <AnswerInputs q={q} state={state} onChange={patch} disabled={busy} tabOn={tabOn && !waitingAgent} />
      )}
      <div className="qa-clarify-note">
        <span>{clarify ? 'Cevap yerine netleştirme isteği gidecek' : 'Önce netleştirme mi istiyorsunuz?'}</span>
        <Toggle size="sm" label="Netleştirme istiyorum" checked={clarify} onChange={setClarify} disabled={busy} />
      </div>
      {error && (
        <p className="qa-error" role="alert">
          {error}
        </p>
      )}
      {note && (
        <p className="qa-muted" role="status">
          {note}
        </p>
      )}
      <div className="qa-actions">
        <Button variant="primary" type="submit" loading={busy} className="qa-submit">
          {clarify ? 'Netleştirme iste' : 'Cevapla'}
        </Button>
        {!clarify && (
          <Button type="button" variant="subtle" size="sm" disabled={busy || !hasInput(q, state)} onClick={() => void saveDraft()}>
            Taslağı kaydet
          </Button>
        )}
      </div>
      {q.roundId && (
        <Link className="qa-muted" to={`/sorular/tur/${encodeURIComponent(q.roundId)}`}>
          Turdaki tüm soruları birlikte yanıtla
        </Link>
      )}
    </form>
  )
}

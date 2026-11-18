import { useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, Lozenge, Radio, Textarea } from '../../ui'
import { useStore } from '../../mocks/store'
import { KIND_LABEL, summarizeTyped, type Question } from '@tabtab/domain'
import type { AnswerInput } from '../../repo'

/**
 * Şık seç + yorum + Cevapla. Sohbet kartında ve diyagram popover'ında ortak.
 * `answerFn` verilirse (http modu) cevap sunucuya oradan gider; verilmezse mock store'a.
 */
export function QuestionForm({ question, onAnswered, answerFn }: { question: Question; onAnswered?: () => void; answerFn?: (id: string, input: AnswerInput) => void | Promise<unknown> }) {
  const storeAnswer = useStore((s) => s.answerQuestion)
  const answer = answerFn ?? storeAnswer
  const name = useId()
  const [choice, setChoice] = useState<string>('')
  const [comment, setComment] = useState('')

  // WP-12: şıklı tek seçim dışındaki türler (çoklu seçim, sıralama, sayı, tarih...) soru sayfasında cevaplanır.
  if (question.kind && question.kind !== 'single' && question.status === 'open' && !question.answer) {
    return (
      <div className="qf-done">
        <Lozenge tone="q">{KIND_LABEL[question.kind]}</Lozenge>{' '}
        <Link className="btn sm" to={`/sorular/${question.id}`}>
          Soruyu aç ve cevapla
        </Link>
      </div>
    )
  }

  if (question.status !== 'open' || question.answer) {
    const a = question.answer
    const label = a ? (a.value ? summarizeTyped(a.value, question.options, question.typeSpec) : a.optionId ? question.options.find((o) => o.id === a.optionId)?.label : (a.custom ?? 'Hiçbiri')) : '—'
    if (question.status === 'withdrawn') {
      return (
        <div className="qf-done">
          <Lozenge tone="def">Geri çekildi</Lozenge>
        </div>
      )
    }
    return (
      <div className="qf-done">
        <Lozenge tone="done">Cevaplandı</Lozenge> <span>{label}</span>
        {a?.comment && <div className="subtle">{a.comment}</div>}
      </div>
    )
  }

  const submit = () => {
    if (!choice) return
    answer(question.id, { optionId: choice === '__none' ? null : choice, custom: choice === '__none' ? comment.trim() || undefined : undefined, comment: comment.trim() })
    onAnswered?.()
  }

  return (
    <form
      className="qf"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <fieldset className="qf-opts">
        <legend className="sr-only">{question.key} şıkları</legend>
        {question.options.map((o) => (
          <Radio
            key={o.id}
            name={name}
            value={o.id}
            checked={choice === o.id}
            onChange={() => setChoice(o.id)}
            label={
              <span>
                {o.label}
                {question.recommendedOptionId === o.id && <span className="qf-rec"> Öneri</span>}
                <span className="qf-sub">
                  {o.pros} · {o.cons}
                </span>
              </span>
            }
          />
        ))}
        <Radio name={name} value="__none" checked={choice === '__none'} onChange={() => setChoice('__none')} label="Hiçbiri, şöyle olsun" />
      </fieldset>
      <Textarea aria-label={`${question.key} yorumu`} placeholder="Yorum (isteğe bağlı)" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
      <div className="qf-actions">
        <Button type="submit" variant="primary" size="sm" disabled={!choice}>
          Cevapla
        </Button>
      </div>
    </form>
  )
}
